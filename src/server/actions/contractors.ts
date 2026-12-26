"use server";

import { z } from "zod";
import { revalidatePath } from "next/cache";
import { getAuthenticatedProfile, hasPermission } from "@/lib/supabase/auth";
import { getValidationMessage, toArabicActionError, type ActionResult } from "@/lib/action-result";
import { validateEntityNameGuard } from "@/lib/product-guards";
import { OptionalEgyptianPhoneSchema } from "@/lib/validation";
import { generateEntityCode } from "@/server/services/entity-codes";

const SaveContractorSchema = z.object({
  id: z.string().uuid().optional(),
  name_ar: z.string().trim().min(2, "اسم المقاول مطلوب."),
  phone: OptionalEgyptianPhoneSchema,
  national_id: z
    .string()
    .trim()
    .optional()
    .refine((v) => !v || /^\d{14}$/.test(v), "الرقم القومي يجب أن يتكون من 14 رقماً فقط."),
  address: z.string().trim().optional(),
  commission_type: z.enum(["FIXED", "PERCENT"], {
    errorMap: () => ({ message: "نوع العمولة يجب أن يكون مبلغاً ثابتاً أو نسبة مئوية." }),
  }),
  commission_value: z.number().min(0, "قيمة العمولة لا يمكن أن تكون سالبة."),
  notes: z.string().trim().optional(),
  is_active: z.boolean().default(true),
});

export async function saveContractorAction(
  input: z.input<typeof SaveContractorSchema>
): Promise<ActionResult<{ contractor: unknown }>> {
  const parsed = SaveContractorSchema.safeParse(input);
  if (!parsed.success) {
    return {
      success: false,
      message: getValidationMessage(parsed.error.issues, "يرجى مراجعة بيانات المقاول."),
    };
  }
  try {
    const validated = parsed.data;
    const guardError = validateEntityNameGuard(validated.name_ar, "مقاول");
    if (guardError) {
      return { success: false, message: guardError };
    }
    if (validated.commission_type === "PERCENT" && validated.commission_value > 100) {
      return { success: false, message: "نسبة العمولة لا يمكن أن تتجاوز 100%." };
    }
    const { supabase, profile } = await getAuthenticatedProfile();
    if (!hasPermission(profile, "sales_create") && !hasPermission(profile, "finance_payment") && !hasPermission(profile, "admin_system_settings")) {
      return { success: false, message: "ليس لديك صلاحية إدارة المقاولين." };
    }

    let dupQuery = supabase
      .from("contractors")
      .select("id, name_ar, phone")
      .eq("organization_id", profile.organization_id);
    if (validated.id) dupQuery = dupQuery.neq("id", validated.id);
    const { data: existingContractors } = await dupQuery;
    const normalizedName = validated.name_ar.trim().toLowerCase();
    const cleanPhone = validated.phone?.trim() || "";
    const duplicate = (existingContractors || []).find(
      (c: any) =>
        String(c.name_ar || "").trim().toLowerCase() === normalizedName ||
        (cleanPhone && String(c.phone || "").trim() === cleanPhone)
    );
    if (duplicate) {
      return {
        success: false,
        message: `يوجد مقاول مسجل بنفس الاسم أو رقم الهاتف (${duplicate.name_ar}).`,
      };
    }

    const basePayload = {
      organization_id: profile.organization_id,
      name_ar: validated.name_ar,
      phone: validated.phone || null,
      national_id: validated.national_id || null,
      address: validated.address || null,
      commission_type: validated.commission_type,
      commission_value: validated.commission_value,
      notes: validated.notes || null,
      is_active: validated.is_active,
      updated_at: new Date().toISOString(),
    };

    const query = validated.id
      ? supabase
          .from("contractors")
          .update(basePayload)
          .eq("id", validated.id)
          .eq("organization_id", profile.organization_id)
          .select("*")
          .single()
      : supabase
          .from("contractors")
          .insert({
            ...basePayload,
            code: generateEntityCode("CNT"),
          })
          .select("*")
          .single();

    const { data, error } = await query;
    if (error || !data) {
      return { success: false, message: toArabicActionError(error, "تعذر حفظ بيانات المقاول.") };
    }

    await supabase.from("audit_logs").insert({
      organization_id: profile.organization_id,
      user_id: profile.id,
      action: validated.id ? "UPDATE_CONTRACTOR" : "CREATE_CONTRACTOR",
      entity_name: "contractors",
      entity_id: data.id,
      new_values: { name_ar: data.name_ar, phone: data.phone, commission_type: data.commission_type, commission_value: data.commission_value },
    });

    revalidatePath("/contractors");
    revalidatePath("/sales/new");
    revalidatePath("/activity");
    return { success: true, contractor: data };
  } catch (err) {
    return { success: false, message: toArabicActionError(err, "تعذر حفظ بيانات المقاول.") };
  }
}

const ContractorSettlementSchema = z.object({
  contractor_id: z.string().uuid("يجب تحديد المقاول."),
  entry_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "تاريخ الصرف غير صحيح."),
  amount: z.number().positive("مبلغ الصرف يجب أن يكون أكبر من الصفر."),
  cashbox_id: z.string().uuid("يجب اختيار الخزينة أو الحساب البنكي."),
  notes: z.string().optional(),
});

export async function recordContractorSettlementAction(
  input: z.input<typeof ContractorSettlementSchema>
): Promise<ActionResult<{ id: string; new_balance: number }>> {
  const parsed = ContractorSettlementSchema.safeParse(input);
  if (!parsed.success) {
    return {
      success: false,
      message: getValidationMessage(parsed.error.issues, "يرجى مراجعة بيانات صرف عمولة المقاول."),
    };
  }
  try {
    const validated = parsed.data;
    const { supabase, profile } = await getAuthenticatedProfile();
    if (!hasPermission(profile, "finance_payment")) {
      return { success: false, message: "ليس لديك صلاحية صرف عمولات المقاولين." };
    }

    const { data: box } = await supabase
      .from("cashboxes")
      .select("name_ar, current_balance")
      .eq("id", validated.cashbox_id)
      .eq("organization_id", profile.organization_id)
      .maybeSingle();
    if (!box) {
      return { success: false, message: "الخزينة أو البنك المحدد غير موجود بالمؤسسة الحالية." };
    }
    if (Number(box.current_balance || 0) < validated.amount) {
      return {
        success: false,
        message: `رصيد "${box.name_ar}" المتاح (${Number(box.current_balance || 0).toFixed(2)} ج.م.) لا يكفي لصرف عمولة المقاول (${validated.amount.toFixed(2)} ج.م.).`,
      };
    }

    const { data, error } = await supabase.rpc("rpc_record_contractor_settlement", {
      p_org_id: profile.organization_id,
      p_contractor_id: validated.contractor_id,
      p_entry_date: validated.entry_date,
      p_amount: validated.amount,
      p_cashbox_id: validated.cashbox_id,
      p_notes: validated.notes || null,
    });

    if (error || !data) {
      return { success: false, message: toArabicActionError(error, "تعذر صرف عمولة المقاول.") };
    }

    await supabase.from("audit_logs").insert({
      organization_id: profile.organization_id,
      user_id: profile.id,
      action: "RECORD_CONTRACTOR_SETTLEMENT",
      entity_name: "contractor_ledger_entries",
      entity_id: String((data as any).id || validated.contractor_id),
      new_values: { contractor_id: validated.contractor_id, amount: validated.amount, cashbox_id: validated.cashbox_id },
    });

    revalidatePath("/contractors");
    revalidatePath("/finance");
    revalidatePath("/reports");
    revalidatePath("/activity");
    return {
      success: true,
      id: String((data as any).id || ""),
      new_balance: Number((data as any).new_balance || 0),
    };
  } catch (err) {
    return { success: false, message: toArabicActionError(err, "تعذر صرف عمولة المقاول.") };
  }
}

export async function deleteContractorAction(contractorId: string): Promise<ActionResult> {
  const parsed = z.string().uuid("معرف المقاول غير صحيح.").safeParse(contractorId);
  if (!parsed.success) return { success: false, message: "معرف المقاول غير صحيح." };
  try {
    const { supabase, profile } = await getAuthenticatedProfile();
    if (!hasPermission(profile, "admin_system_settings") && !hasPermission(profile, "finance_payment")) {
      return { success: false, message: "ليس لديك صلاحية حذف المقاولين." };
    }
    const { count: invCount } = await supabase
      .from("sales_invoices")
      .select("id", { count: "exact", head: true })
      .eq("organization_id", profile.organization_id)
      .eq("contractor_id", parsed.data);
    if ((invCount || 0) > 0) {
      return { success: false, message: "لا يمكن حذف المقاول لوجود فواتير مبيعات مرتبطة به؛ يمكنك تعديل بياناته أو إيقافه." };
    }
    const { count: ledgerCount } = await supabase
      .from("contractor_ledger_entries")
      .select("id", { count: "exact", head: true })
      .eq("organization_id", profile.organization_id)
      .eq("contractor_id", parsed.data);
    if ((ledgerCount || 0) > 0) {
      return { success: false, message: "لا يمكن حذف المقاول لوجود حركات عمولات أو صرف مسجلة في حسابه." };
    }
    const { error } = await supabase
      .from("contractors")
      .delete()
      .eq("id", parsed.data)
      .eq("organization_id", profile.organization_id);
    if (error) {
      return { success: false, message: toArabicActionError(error, "تعذر حذف المقاول.") };
    }
    revalidatePath("/contractors");
    revalidatePath("/sales/new");
    return { success: true };
  } catch (err) {
    return { success: false, message: toArabicActionError(err, "تعذر حذف المقاول.") };
  }
}
