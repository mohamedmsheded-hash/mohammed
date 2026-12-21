"use server";

import { z } from "zod";
import { getAuthenticatedProfile, hasPermission } from "@/lib/supabase/auth";
import { revalidatePath } from "next/cache";
import { getValidationMessage, toArabicActionError, withSafeRevalidation, type ActionResult } from "@/lib/action-result";

const StockAdjustmentSchema = z.object({
  organization_id: z.string().uuid("معرّف المؤسسة غير صالح"),
  warehouse_id: z.string().uuid("المخزن مطلوب أو غير صالح"),
  product_id: z.string().uuid("الصنف مطلوب أو غير صالح"),
  product_size_id: z.string().uuid().nullable().optional(),
  adjustment_type: z.enum(["ADD", "SUB"], { errorMap: () => ({ message: "نوع التسوية غير صالح" }) }),
  quantity: z.number({ invalid_type_error: "الكمية غير صالحة" }).positive("الكمية يجب أن تكون أكبر من الصفر"),
  reason: z.string({ required_error: "سبب التسوية الجردية مطلوب." }).trim().min(3, "سبب التسوية الجردية مطلوب (3 أحرف على الأقل).").max(500, "السبب يجب ألا يتجاوز 500 حرف"),
  created_by: z.string().uuid().optional(),
});

export type StockAdjustmentInput = z.input<typeof StockAdjustmentSchema>;
export type StockAdjustmentField = "warehouse_id" | "product_id" | "adjustment_type" | "quantity" | "reason";
export type StockAdjustmentFieldErrors = Partial<Record<StockAdjustmentField, string>>;
export type StockAdjustmentActionResult =
  | { success: true; movementId?: string; baseQuantity: number; balanceAfter: number; message?: string }
  | { success: false; message: string; fieldErrors?: StockAdjustmentFieldErrors };

function getStockAdjustmentValidationResult(error: z.ZodError): StockAdjustmentActionResult {
  const fieldErrors: StockAdjustmentFieldErrors = {};
  const fields: StockAdjustmentField[] = ["warehouse_id", "product_id", "adjustment_type", "quantity", "reason"];

  for (const issue of error.issues) {
    const field = issue.path[0];
    if (typeof field === "string" && fields.includes(field as StockAdjustmentField)) {
      fieldErrors[field as StockAdjustmentField] ??= issue.message;
    }
  }

  return { success: false, message: "يرجى مراجعة بيانات التسوية الجردية.", fieldErrors };
}

function getStockAdjustmentArabicError(error: unknown): string {
  if (error instanceof Error && /[\u0600-\u06FF]/.test(error.message)) return error.message;
  return "تعذر تسجيل التسوية الجردية. أعد المحاولة أو تواصل مع المسؤول.";
}

/**
 * Creates an approved stock adjustment recorded in the append-only stock ledger.
 */
export async function createStockAdjustmentAction(input: StockAdjustmentInput): Promise<StockAdjustmentActionResult> {
  try {
    const parsed = StockAdjustmentSchema.safeParse(input);
    if (!parsed.success) return getStockAdjustmentValidationResult(parsed.error);
    const validated = parsed.data;
    const { supabase, profile } = await getAuthenticatedProfile();

    if (!hasPermission(profile, "inventory_adjust")) {
      return { success: false, message: "ليس لديك صلاحية تسوية المخزون." };
    }

    if (validated.organization_id !== profile.organization_id) {
      return { success: false, message: "لا يمكن تنفيذ تسوية لمؤسسة أخرى." };
    }

    const { data: product, error: productError } = await supabase
      .from("products")
      .select("base_unit_id")
      .eq("id", validated.product_id)
      .eq("organization_id", profile.organization_id)
      .single();

    if (productError || !product?.base_unit_id) {
      return { success: false, message: "تعذر تحديد وحدة الأساس للصنف؛ لم يتم تسجيل التسوية." };
    }

    const { data, error } = await supabase.rpc("rpc_adjust_stock_atomic", {
      p_organization_id: validated.organization_id,
      p_warehouse_id: validated.warehouse_id,
      p_product_id: validated.product_id,
      p_entered_unit_id: product.base_unit_id,
      p_adjustment_type: validated.adjustment_type,
      p_entered_quantity: validated.quantity,
      p_reason: validated.reason.trim(),
      p_product_size_id: validated.product_size_id || null,
    });

    if (error) return { success: false, message: getStockAdjustmentArabicError(error) };

    const result = data as { success?: boolean; movementId?: string; baseQuantity?: number; balanceAfter?: number } | null;
    if (!result?.success) {
      return { success: false, message: "لم تؤكد قاعدة البيانات تسجيل التسوية؛ أعد المحاولة أو تواصل مع المسؤول." };
    }

    return await withSafeRevalidation(
      {
        success: true as const,
        movementId: result.movementId,
        baseQuantity: Number(result.baseQuantity || 0),
        balanceAfter: Number(result.balanceAfter || 0),
      },
      () => {
        revalidatePath("/inventory");
        revalidatePath("/products");
        revalidatePath("/");
      }
    );
  } catch (error) {
    if (error instanceof z.ZodError) return getStockAdjustmentValidationResult(error);
    return { success: false, message: getStockAdjustmentArabicError(error) };
  }
}

const StockTransferSchema = z.object({
  organization_id: z.string().uuid("معرف المؤسسة غير صحيح."),
  source_warehouse_id: z.string().uuid("المخزن المصدر مطلوب."),
  target_warehouse_id: z.string().uuid("المخزن الوجهة مطلوب."),
  product_id: z.string().uuid("الصنف مطلوب."),
  product_size_id: z.string().uuid().nullable().optional(),
  quantity: z.number({ invalid_type_error: "الكمية غير صالحة." }).positive("الكمية يجب أن تكون أكبر من الصفر."),
  reason: z.string().trim().min(3, "سبب التحويل مطلوب (3 أحرف على الأقل، مثال: تحويل هالك لمخزن التوالف)."),
  created_by: z.string().uuid().optional(),
});

export type StockTransferInput = z.input<typeof StockTransferSchema>;

/**
 * Transfers stock between two warehouses atomically in the stock ledger.
 */
export async function transferStockAction(
  input: StockTransferInput
): Promise<ActionResult<{ transferDocId?: string; baseQuantity: number; sourceBalanceAfter: number; targetBalanceAfter: number }>> {
  const parsed = StockTransferSchema.safeParse(input);
  if (!parsed.success) {
    return {
      success: false,
      message: getValidationMessage(parsed.error.issues, "يرجى مراجعة بيانات التحويل المخزني."),
    };
  }
  try {
    const validated = parsed.data;
    if (validated.source_warehouse_id === validated.target_warehouse_id) {
      return { success: false, message: "لا يمكن التحويل لنفس المخزن المصدر؛ اختر مخزناً وجهة مختلفاً." };
    }

    const { supabase, profile } = await getAuthenticatedProfile();

    if (!hasPermission(profile, "inventory_transfer")) {
      return { success: false, message: "ليس لديك صلاحية التحويل بين المخازن." };
    }

    if (validated.organization_id !== profile.organization_id) {
      return { success: false, message: "لا يمكن تنفيذ تحويل لمؤسسة أخرى." };
    }

    const { data: product, error: productError } = await supabase
      .from("products")
      .select("base_unit_id")
      .eq("id", validated.product_id)
      .eq("organization_id", profile.organization_id)
      .single();

    if (productError || !product?.base_unit_id) {
      return { success: false, message: "تعذر تحديد وحدة الأساس للصنف؛ لم يتم تسجيل التحويل." };
    }

    const { data, error } = await supabase.rpc("rpc_transfer_stock_atomic", {
      p_organization_id: validated.organization_id,
      p_source_warehouse_id: validated.source_warehouse_id,
      p_target_warehouse_id: validated.target_warehouse_id,
      p_product_id: validated.product_id,
      p_entered_unit_id: product.base_unit_id,
      p_entered_quantity: validated.quantity,
      p_reason: validated.reason,
      p_product_size_id: validated.product_size_id || null,
    });

    if (error) {
      return { success: false, message: toArabicActionError(error, "الرصيد غير كافٍ أو تعذر تنفيذ التحويل المخزني.") };
    }

    const result = data as any;
    return await withSafeRevalidation(
      {
        success: true as const,
        transferDocId: result?.transferDocumentId,
        baseQuantity: Number(result?.baseQuantity || 0),
        sourceBalanceAfter: Number(result?.sourceBalanceAfter || 0),
        targetBalanceAfter: Number(result?.targetBalanceAfter || 0),
      },
      () => {
        revalidatePath("/inventory");
        revalidatePath("/reports");
        revalidatePath("/activity");
      }
    );
  } catch (err) {
    return { success: false, message: toArabicActionError(err, "تعذر تنفيذ التحويل المخزني.") };
  }
}
