"use server";

import { z } from "zod";
import { getAuthenticatedProfile, hasPermission } from "@/lib/supabase/auth";
import { getValidationMessage, toArabicActionError, type ActionResult } from "@/lib/action-result";
import { validateDocumentDate } from "@/lib/validation";
import { computeGoodsReceiptDisplayWeightKg } from "@/lib/weight-conversion";
import { revalidatePath } from "next/cache";

const PurchaseLineSchema = z.object({
  product_id: z.string().uuid("معرف الصنف غير صحيح"),
  product_size_id: z.string().uuid().nullable().optional(),
  size_label_snap: z.string().nullable().optional(),
  received_qty: z.number().positive("الكمية يجب أن تكون أكبر من الصفر"),
  entered_unit_id: z.string().uuid("معرف الوحدة غير صحيح"),
  conversion_factor: z.number().positive().default(1),
  purchase_unit_price: z.number().min(0, "سعر الشراء لا يمكن أن يكون سالباً"),
});

const GoodsReceiptExpenseSchema = z.object({
  expense_type: z.enum(["FREIGHT", "UNLOADING_MASHAL", "WEIGHING"]),
  amount: z.number().positive("قيمة المصروف يجب أن تكون موجبة"),
  paid_to: z.string().optional(),
  notes: z.string().optional(),
});

const CreateGoodsReceiptSchema = z.object({
  organization_id: z.string().uuid(),
  warehouse_id: z.string().uuid("المخزن المستلم مطلوب"),
  supplier_id: z.string().uuid("المورد مطلوب"),
  supplier_invoice_ref: z.string().optional(),
  receipt_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "تاريخ الاستلام غير صحيح"),
  truck_plate: z.string().nullable().optional(),
  gross_weight_kg: z.number().nullable().optional(),
  tare_weight_kg: z.number().nullable().optional(),
  net_weight_kg: z.number().nullable().optional(),
  notes: z.string().optional(),
  lines: z.array(PurchaseLineSchema).min(1, "يجب إضافة صنف واحد على الأقل في إذن الاستلام"),
  expenses: z.array(GoodsReceiptExpenseSchema).default([]),
});

export type CreateGoodsReceiptInput = z.input<typeof CreateGoodsReceiptSchema>;

export async function cancelGoodsReceiptAction(receiptId: string, reason: string) {
  try {
    const id = z.string().uuid("معرف إذن الاستلام غير صحيح").parse(receiptId);
    const cleanReason = z.string().trim().min(3, "سبب إلغاء إذن الاستلام مطلوب").parse(reason);
    const { supabase, profile } = await getAuthenticatedProfile();

    if (!hasPermission(profile, "purchases_create")) {
      return { success: false, message: "ليس لديك صلاحية إلغاء أذون الاستلام" };
    }

    const { data, error } = await supabase.rpc("rpc_cancel_goods_receipt", {
      p_receipt_id: id,
      p_reason: cleanReason,
    });
    if (error) return { success: false, message: toArabicActionError(error, "تعذر إلغاء إذن الاستلام") };

    revalidatePath("/purchases");
    revalidatePath("/inventory");
    revalidatePath("/suppliers");
    revalidatePath("/reports");
    revalidatePath("/activity");
    revalidatePath("/");

    return { success: true, data };
  } catch (err) {
    return { success: false, message: toArabicActionError(err, "تعذر إلغاء إذن الاستلام") };
  }
}

/**
 * Creates a goods receipt with landed costs, generates open FIFO cost layers,
 * records positive stock movements, and updates supplier balance.
 */
export async function createGoodsReceiptAction(
  input: CreateGoodsReceiptInput
): Promise<ActionResult<{ receiptId: string; receiptNumber: string }>> {
  const parsed = CreateGoodsReceiptSchema.safeParse(input ?? {});
  if (!parsed.success) {
    return {
      success: false,
      message: getValidationMessage(parsed.error.issues, "يرجى مراجعة بيانات إذن الاستلام."),
    };
  }

  try {
    const validated = parsed.data;
    const dateError = validateDocumentDate(validated.receipt_date, { label: "تاريخ الاستلام" });
    if (dateError) {
      return { success: false, message: dateError };
    }
    const { supabase, profile } = await getAuthenticatedProfile();

    if (validated.organization_id !== profile.organization_id) {
      return { success: false, message: "لا يمكن إنشاء إذن استلام لمؤسسة أخرى." };
    }
    if (!hasPermission(profile, "purchases_create")) {
      return { success: false, message: "ليس لديك صلاحية تسجيل شحنات المشتريات." };
    }

    const { data: nextNum } = await supabase.rpc("get_next_document_number", {
      p_org_id: validated.organization_id,
      p_doc_type: "GR",
      p_prefix: "GR",
    });

    const receiptNumber = nextNum || `GR-${Date.now()}`;

    // Compute net weight from weighbridge gross/tare when weighed, else estimate from lines (tons/kg/bags).
    const hasWeighedNet =
      (validated.net_weight_kg != null && validated.net_weight_kg > 0) ||
      (validated.gross_weight_kg != null && validated.tare_weight_kg != null && validated.gross_weight_kg > validated.tare_weight_kg);
    let bagMap = new Map<string, number | null>();
    let unitCodeMap = new Map<string, string>();
    if (!hasWeighedNet) {
      const productIds = [...new Set(validated.lines.map((l) => l.product_id))];
      const unitIds = [...new Set(validated.lines.map((l) => l.entered_unit_id))];
      const [{ data: prodRows }, { data: unitRows }] = await Promise.all([
        supabase.from("products").select("id,bag_weight_kg").in("id", productIds),
        supabase.from("units").select("id,code").in("id", unitIds),
      ]);
      bagMap = new Map((prodRows || []).map((p: any) => [p.id, p.bag_weight_kg ? Number(p.bag_weight_kg) : null]));
      unitCodeMap = new Map((unitRows || []).map((u: any) => [u.id, String(u.code || "")]));
    }
    const computedWeight = computeGoodsReceiptDisplayWeightKg({
      netWeightKg: validated.net_weight_kg,
      grossWeightKg: validated.gross_weight_kg,
      tareWeightKg: validated.tare_weight_kg,
      lines: validated.lines.map((l) => ({
        receivedQty: l.received_qty,
        unitCode: unitCodeMap.get(l.entered_unit_id) || "",
        bagWeightKg: bagMap.get(l.product_id) ?? null,
      })),
    });
    const computedNetWeight = computedWeight.kg > 0 ? computedWeight.kg : null;

    const { data: receipt, error: rcptErr } = await supabase
      .from("goods_receipts")
      .insert({
        organization_id: validated.organization_id,
        warehouse_id: validated.warehouse_id,
        supplier_id: validated.supplier_id,
        receipt_number: receiptNumber,
        supplier_invoice_ref: validated.supplier_invoice_ref || null,
        receipt_date: validated.receipt_date,
        truck_plate: validated.truck_plate || null,
        gross_weight_kg: validated.gross_weight_kg ?? null,
        tare_weight_kg: validated.tare_weight_kg ?? null,
        net_weight_kg: computedNetWeight,
        notes: validated.notes || null,
        received_by: profile.id,
      })
      .select("id, receipt_number")
      .single();

    if (rcptErr || !receipt) {
      return { success: false, message: toArabicActionError(rcptErr, "فشل إنشاء رأس إذن الاستلام.") };
    }

    const totalFreight = (validated.expenses || [])
      .filter((e) => e.expense_type === "FREIGHT")
      .reduce((sum, e) => sum + Number(e.amount || 0), 0);
    const totalUnloadingAndWeighing = (validated.expenses || [])
      .filter((e) => e.expense_type === "UNLOADING_MASHAL" || e.expense_type === "WEIGHING")
      .reduce((sum, e) => sum + Number(e.amount || 0), 0);
    const totalBaseQty = validated.lines.reduce(
      (sum, l) => sum + Number((l.received_qty * (l.conversion_factor || 1)).toFixed(3)),
      0
    );
    const freightPerBaseUnit = totalBaseQty > 0 ? totalFreight / totalBaseQty : 0;
    const unloadingPerBaseUnit = totalBaseQty > 0 ? totalUnloadingAndWeighing / totalBaseQty : 0;

    const linesToInsert = validated.lines.map((line) => {
      const baseQty = Number((line.received_qty * (line.conversion_factor || 1)).toFixed(3));
      const goodsTotal = line.received_qty * line.purchase_unit_price;
      const lineLandedTotal = goodsTotal + (freightPerBaseUnit + unloadingPerBaseUnit) * baseQty;
      return {
        goods_receipt_id: receipt.id,
        product_id: line.product_id,
        product_size_id: line.product_size_id || null,
        size_label_snap: line.size_label_snap || null,
        received_qty_entered: line.received_qty,
        entered_unit_id: line.entered_unit_id,
        conversion_factor: line.conversion_factor || 1,
        base_unit_qty: baseQty,
        purchase_unit_price: line.purchase_unit_price,
        allocated_freight_unit: Number(freightPerBaseUnit.toFixed(4)),
        allocated_unloading_unit: Number(unloadingPerBaseUnit.toFixed(4)),
        total_line_cost: Number(lineLandedTotal.toFixed(2)),
      };
    });

    const { error: linesErr } = await supabase
      .from("goods_receipt_lines")
      .insert(linesToInsert);

    if (linesErr) {
      return { success: false, message: toArabicActionError(linesErr, "فشل تسجيل سطور الاستلام.") };
    }

    if (validated.expenses && validated.expenses.length > 0) {
      const expensesToInsert = validated.expenses.map((exp) => ({
        goods_receipt_id: receipt.id,
        expense_type: exp.expense_type,
        amount: exp.amount,
        paid_to: exp.paid_to || null,
        allocation_method: "BY_WEIGHT",
        notes: exp.notes || null,
      }));

      const { error: expErr } = await supabase
        .from("goods_receipt_expenses")
        .insert(expensesToInsert);

      if (expErr) {
        return { success: false, message: toArabicActionError(expErr, "فشل تسجيل مصاريف التوريد.") };
      }
    }

    const { error: rpcErr } = await supabase.rpc("rpc_receive_goods_with_layers", {
      p_receipt_id: receipt.id,
    });

    if (rpcErr) {
      return { success: false, message: toArabicActionError(rpcErr, "فشل ترحيل طبقات تكلفة الاستلام.") };
    }

    try {
      revalidatePath("/purchases");
      revalidatePath("/inventory");
      revalidatePath("/suppliers");
      revalidatePath("/products");
      revalidatePath("/reports");
      revalidatePath("/");
    } catch {
      // ignore revalidation errors in non-request contexts
    }

    return { success: true, receiptId: receipt.id, receiptNumber: receipt.receipt_number };
  } catch (err) {
    return { success: false, message: toArabicActionError(err, "تعذر تسجيل إذن الاستلام. تحقق من البيانات وحاول مرة أخرى.") };
  }
}
