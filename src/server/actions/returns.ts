"use server";

import { z } from "zod";
import { getAuthenticatedProfile, hasPermission } from "@/lib/supabase/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { getSalesReturnDatabaseErrorMessage } from "@/lib/sales-return-errors";
import { revalidatePath } from "next/cache";

const ReturnLineItemSchema = z.object({
  original_line_id: z.string().uuid("معرف بند الفاتورة غير صحيح"),
  returned_qty: z.number().positive("الكمية المرتجعة يجب أن تكون أكبر من الصفر"),
  is_damaged: z.boolean().default(false),
  custom_notes: z.string().optional(),
});

const ProcessSalesReturnSchema = z.object({
  original_invoice_id: z.string().uuid("معرف الفاتورة الأصلية مطلوب"),
  return_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "تاريخ المرتجع غير صحيح"),
  reason: z.string().min(3, "سبب المرتجع مطلوب بالتفصيل للتدقيق"),
  refund_method: z.enum(["CASH", "CREDIT"]),
  cashbox_id: z.string().uuid().optional().nullable(),
  approved_by: z.string().uuid("معرف المستخدم المعتمد مطلوب").optional(),
  lines: z.array(ReturnLineItemSchema).min(1, "يجب تحديد صنف واحد على الأقل للمرتجع"),
});

export type ProcessSalesReturnInput = z.input<typeof ProcessSalesReturnSchema>;

export async function getSalesReturnApproverNames(approverIds: string[]) {
  try {
    const ids = [...new Set(approverIds)];
    const validatedIds = z.array(z.string().uuid()).max(100).parse(ids);
    const { profile } = await getAuthenticatedProfile();

    if (!hasPermission(profile, "page_returns_view") && !hasPermission(profile, "sales_return_approve")) {
      return { success: false as const, error: "ليس لديك صلاحية عرض أسماء معتمدي المرتجعات" };
    }

    if (validatedIds.length === 0) {
      return { success: true as const, names: {} as Record<string, string> };
    }

    const admin = createAdminClient();
    const { data, error } = await admin.from("profiles")
      .select("id,full_name")
      .eq("organization_id", profile.organization_id)
      .in("id", validatedIds);

    if (error) {
      return { success: false as const, error: "تعذر تحميل أسماء معتمدي المرتجعات" };
    }

    return {
      success: true as const,
      names: Object.fromEntries((data || []).map((item) => [item.id, item.full_name || "موظف غير معروف"])),
    };
  } catch (error) {
    return {
      success: false as const,
      error: error instanceof Error ? error.message : "تعذر تحميل أسماء معتمدي المرتجعات",
    };
  }
}

export async function processSalesReturn(input: ProcessSalesReturnInput) {
  try {
    const validated = ProcessSalesReturnSchema.parse(input);
    const { supabase, profile } = await getAuthenticatedProfile();

    if (!hasPermission(profile, "sales_return_approve")) {
      return { success: false as const, error: "ليس لديك صلاحية اعتماد مرتجعات المبيعات" };
    }

    if (validated.refund_method === "CASH") {
      if (!validated.cashbox_id) {
        return { success: false as const, error: "يجب تحديد الخزينة لصرف المرتجع النقدي" };
      }
      const { data: box } = await supabase
        .from("cashboxes")
        .select("name_ar, current_balance")
        .eq("id", validated.cashbox_id)
        .eq("organization_id", profile.organization_id)
        .maybeSingle();
      if (!box) {
        return { success: false as const, error: "الخزينة المحددة غير موجودة بالمؤسسة الحالية." };
      }
      if (Number(box.current_balance || 0) <= 0) {
        return {
          success: false as const,
          error: `رصيد "${box.name_ar}" المتاح (${Number(box.current_balance || 0).toFixed(2)} ج.م.) لا يكفي لرد قيمة المرتجع نقداً.`,
        };
      }
    }

    const { data, error } = await supabase.rpc("rpc_process_sales_return", {
      p_original_invoice_id: validated.original_invoice_id,
      p_return_date: validated.return_date,
      p_reason: validated.reason,
      p_refund_method: validated.refund_method,
      p_cashbox_id: validated.cashbox_id || null,
      p_approved_by: profile.id,
      p_lines: validated.lines,
    });

    if (error) {
      return { success: false as const, error: getSalesReturnDatabaseErrorMessage(error) };
    }
    if (!data) {
      return { success: false as const, error: "لم يتم إنشاء المرتجع. أعد المحاولة أو تواصل مع مسؤول النظام." };
    }

    revalidatePath("/returns");
    revalidatePath("/sales");
    revalidatePath("/inventory");
    revalidatePath("/finance");

    return {
      success: true as const,
      data: {
        ...data,
        approved_by: profile.id,
        approved_by_name: profile.full_name || "موظف غير معروف",
      },
    };
  } catch (error) {
    const message = error instanceof z.ZodError
      ? error.issues[0]?.message || "بيانات المرتجع غير صالحة"
      : error instanceof Error
        ? error.message
        : "فشل تسجيل المرتجع. حاول مرة أخرى.";
    return { success: false as const, error: message };
  }
}

const VoidSalesReturnSchema = z.object({
  return_id: z.string().uuid("معرف المرتجع غير صحيح"),
  reason: z.string().trim().min(3, "سبب إلغاء المرتجع مطلوب بالتفصيل للتدقيق"),
});

export async function voidSalesReturn(returnId: string, reason: string) {
  try {
    const validated = VoidSalesReturnSchema.parse({ return_id: returnId, reason });
    const { supabase, profile } = await getAuthenticatedProfile();

    if (!hasPermission(profile, "sales_return_approve")) {
      return { success: false as const, error: "ليس لديك صلاحية إلغاء مرتجعات المبيعات" };
    }

    const { data, error } = await supabase.rpc("rpc_void_sales_return", {
      p_return_id: validated.return_id,
      p_reason: validated.reason,
    });

    if (error) {
      const message = /[\u0600-\u06FF]/.test(error.message || "")
        ? error.message
        : "تعذر إلغاء المرتجع. أعد المحاولة أو تواصل مع مسؤول النظام.";
      return { success: false as const, error: message };
    }
    if (!data) {
      return { success: false as const, error: "لم يتم إلغاء المرتجع. أعد المحاولة أو تواصل مع مسؤول النظام." };
    }

    revalidatePath("/returns");
    revalidatePath("/sales");
    revalidatePath("/customers");
    revalidatePath("/reports");
    revalidatePath("/");

    return { success: true as const, data };
  } catch (error) {
    const message = error instanceof z.ZodError
      ? error.issues[0]?.message || "بيانات إلغاء المرتجع غير صالحة"
      : error instanceof Error && /[\u0600-\u06FF]/.test(error.message)
        ? error.message
        : "تعذر إلغاء المرتجع. أعد المحاولة أو تواصل مع مسؤول النظام.";
    return { success: false as const, error: message };
  }
}
