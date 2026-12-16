"use server";

import { z } from "zod";
import { getAuthenticatedProfile, hasPermission } from "@/lib/supabase/auth";
import { getValidationMessage, toArabicActionError, type ActionResult } from "@/lib/action-result";
import { revalidatePath } from "next/cache";
import { generateEntityCode } from "@/server/services/entity-codes";

const PaymentMethodSchema = z.object({
  id: z.string().uuid().optional(),
  code: z.string().trim().min(2).optional(),
  name_ar: z.string().trim().min(2),
  method_type: z.enum(["CASH", "BANK_TRANSFER", "INSTAPAY", "WALLET", "CHEQUE", "CREDIT", "CUSTOM"]).default("CUSTOM"),
  cashbox_id: z.string().uuid().nullable().optional(),
  requires_proof_image: z.boolean().default(false),
  requires_verification: z.boolean().default(false),
  account_details: z.string().nullable().optional(),
  is_active: z.boolean().default(true),
  sort_order: z.number().int().default(10),
});

/**
 * Req #9: Add or update configurable payment methods in Settings.
 */
export async function savePaymentMethodAction(
  input: z.input<typeof PaymentMethodSchema>
): Promise<ActionResult<{ paymentMethod: unknown }>> {
  const parsed = PaymentMethodSchema.safeParse(input);
  if (!parsed.success) {
    return {
      success: false,
      message: getValidationMessage(parsed.error.issues, "يرجى مراجعة بيانات طريقة الدفع."),
    };
  }
  try {
    const validated = parsed.data;
    const { supabase, profile } = await getAuthenticatedProfile();

    if (!hasPermission(profile, "admin_system_settings") && !hasPermission(profile, "finance_receipt")) {
      return { success: false, message: "ليس لديك صلاحية إدارة طرق الدفع." };
    }

    const row = {
      organization_id: profile.organization_id,
      code: validated.id ? validated.code?.toUpperCase().replace(/\s+/g, "_") : generateEntityCode("PM"),
      name_ar: validated.name_ar,
      method_type: validated.method_type,
      cashbox_id: validated.cashbox_id || null,
      requires_proof_image: validated.requires_proof_image,
      requires_verification: validated.requires_verification,
      account_details: validated.account_details || null,
      is_active: validated.is_active,
      sort_order: validated.sort_order,
    };

    const query = validated.id
      ? supabase.from("payment_methods").update(row).eq("id", validated.id).eq("organization_id", profile.organization_id).select("*").single()
      : supabase.from("payment_methods").insert(row).select("*").single();

    const { data, error } = await query;
    if (error || !data) {
      return { success: false, message: toArabicActionError(error, "تعذر حفظ طريقة الدفع.") };
    }

    revalidatePath("/settings");
    revalidatePath("/finance");
    revalidatePath("/sales/new");
    return { success: true, paymentMethod: data };
  } catch (err) {
    return { success: false, message: toArabicActionError(err, "تعذر حفظ طريقة الدفع.") };
  }
}

const ReceiptSplitSchema = z.object({
  payment_method_id: z.string().uuid().nullable().optional(),
  payment_method_name: z.string(),
  cashbox_id: z.string().uuid(),
  amount: z.number().positive(),
  proof_image_url: z.string().nullable().optional(),
  reference_no: z.string().nullable().optional(),
});

const ReceiptVoucherSchema = z.object({
  organization_id: z.string().uuid().optional(),
  cashbox_id: z.string().uuid("يجب اختيار الخزينة"),
  customer_id: z.string().uuid().nullable().optional(),
  sales_invoice_id: z.string().uuid().nullable().optional(),
  reservation_id: z.string().uuid().nullable().optional(),
  payment_method_id: z.string().uuid().nullable().optional(),
  receipt_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "تاريخ السند غير صحيح"),
  amount: z.number().positive("المبلغ يجب أن يكون أكبر من الصفر"),
  payment_method: z.string().default("CASH"),
  proof_image_url: z.string().nullable().optional(),
  requires_verification: z.boolean().default(false),
  total_required_snapshot: z.number().nullable().optional(),
  previously_paid_snapshot: z.number().nullable().optional(),
  splits: z.array(ReceiptSplitSchema).default([]),
  notes: z.string().optional(),
});

export type ReceiptVoucherInput = z.input<typeof ReceiptVoucherSchema>;

/**
 * Req #4 & #9: Partial/Full Payment Receipt Voucher with proof photo, pending verification, and split payments.
 */
export async function createReceiptVoucherAction(
  input: ReceiptVoucherInput
): Promise<ActionResult<{ voucherId: string; receiptNumber: string; verificationStatus: string }>> {
  const parsed = ReceiptVoucherSchema.safeParse(input);
  if (!parsed.success) {
    return {
      success: false,
      message: getValidationMessage(parsed.error.issues, "يرجى مراجعة بيانات سند القبض."),
    };
  }
  try {
    const validated = parsed.data;
    const { supabase, profile } = await getAuthenticatedProfile();
    const effectiveOrgId = validated.organization_id || profile.organization_id;

    if (effectiveOrgId !== profile.organization_id) {
      return { success: false, message: "لا يمكن إنشاء سند لمؤسسة أخرى." };
    }
    if (!hasPermission(profile, "finance_receipt")) {
      return { success: false, message: "ليس لديك صلاحية إصدار سندات قبض." };
    }

    const { data: nextNum } = await supabase.rpc("get_next_document_number", {
      p_org_id: effectiveOrgId,
      p_doc_type: "REC",
      p_prefix: "REC",
    });
    const receiptNumber = nextNum || `REC-${Date.now()}`;

    const totalReq = validated.total_required_snapshot ?? null;
    const prevPaid = validated.previously_paid_snapshot ?? 0;
    const remainingAfter = totalReq !== null ? Math.max(0, totalReq - prevPaid - validated.amount) : null;
    const verificationStatus = validated.requires_verification ? "PENDING_REVIEW" : "APPROVED";

    const { data: voucher, error: vchErr } = await supabase
      .from("receipts")
      .insert({
        organization_id: effectiveOrgId,
        cashbox_id: validated.cashbox_id,
        customer_id: validated.customer_id || null,
        sales_invoice_id: validated.sales_invoice_id || null,
        reservation_id: validated.reservation_id || null,
        payment_method_id: validated.payment_method_id || null,
        receipt_number: receiptNumber,
        receipt_date: validated.receipt_date,
        amount: validated.amount,
        payment_method: validated.payment_method,
        proof_image_url: validated.proof_image_url || null,
        verification_status: verificationStatus,
        verified_by: verificationStatus === "APPROVED" ? profile.id : null,
        verified_at: verificationStatus === "APPROVED" ? new Date().toISOString() : null,
        total_required_snapshot: totalReq,
        previously_paid_snapshot: prevPaid,
        remaining_after_snapshot: remainingAfter,
        notes: validated.notes || null,
        received_by: profile.id,
      })
      .select("id, receipt_number, verification_status")
      .single();

    if (vchErr || !voucher) {
      return { success: false, message: toArabicActionError(vchErr, "فشل إنشاء سند القبض.") };
    }

    if (validated.splits && validated.splits.length > 0) {
      await supabase.from("receipt_payment_splits").insert(
        validated.splits.map((s) => ({
          receipt_id: voucher.id,
          payment_method_id: s.payment_method_id || null,
          payment_method_name: s.payment_method_name,
          cashbox_id: s.cashbox_id,
          amount: s.amount,
          proof_image_url: s.proof_image_url || null,
          reference_no: s.reference_no || null,
        }))
      );
    }

    // If instant approval (Cash / verified immediately), post to cashbox, customer, reservation & invoice!
    if (verificationStatus === "APPROVED") {
      await applyApprovedReceiptLedgers(supabase, profile.id, {
        id: voucher.id,
        receipt_number: voucher.receipt_number,
        organization_id: effectiveOrgId,
        cashbox_id: validated.cashbox_id,
        customer_id: validated.customer_id,
        reservation_id: validated.reservation_id,
        sales_invoice_id: validated.sales_invoice_id,
        amount: validated.amount,
        notes: validated.notes,
        splits: validated.splits,
      });
    }

    await supabase.from("audit_logs").insert({
      organization_id: effectiveOrgId,
      user_id: profile.id,
      action: "CREATE_RECEIPT_VOUCHER",
      entity_name: "receipts",
      entity_id: voucher.id,
      new_values: {
        receipt_number: voucher.receipt_number,
        amount: validated.amount,
        customer_id: validated.customer_id || null,
        verification_status: verificationStatus,
      },
    });

    revalidatePath("/finance");
    revalidatePath("/customers");
    revalidatePath("/quotes");
    revalidatePath("/sales");
    revalidatePath("/");
    return { success: true, voucherId: voucher.id, receiptNumber: voucher.receipt_number, verificationStatus };
  } catch (err) {
    return { success: false, message: toArabicActionError(err, "تعذر إصدار سند القبض.") };
  }
}

async function applyApprovedReceiptLedgers(supabase: any, userId: string, params: any) {
  const splitsToPost =
    params.splits && params.splits.length > 0
      ? params.splits
      : [{ cashbox_id: params.cashbox_id, amount: params.amount }];

  const movementNotes = params.notes || `تحصيل عميل بسند رقم ${params.receipt_number}`;
  const movementRows = splitsToPost.map((part: any) => ({
    organization_id: params.organization_id,
    cashbox_id: part.cashbox_id,
    movement_type: "RECEIPT",
    amount: part.amount,
    source_doc_type: "RECEIPT_VOUCHER",
    source_doc_id: params.id,
    notes: movementNotes,
    created_by: userId,
  }));

  const cashboxTotals = new Map<string, number>();
  for (const part of splitsToPost) {
    cashboxTotals.set(
      part.cashbox_id,
      (cashboxTotals.get(part.cashbox_id) || 0) + Number(part.amount)
    );
  }
  const cashboxIds = [...cashboxTotals.keys()];

  const [, { data: boxes }] = await Promise.all([
    supabase.from("cash_movements").insert(movementRows),
    supabase.from("cashboxes").select("id, current_balance").in("id", cashboxIds),
  ]);

  if (boxes && boxes.length > 0) {
    await Promise.all(
      boxes.map((box: any) =>
        supabase
          .from("cashboxes")
          .update({
            current_balance: Number(box.current_balance) + (cashboxTotals.get(box.id) || 0),
          })
          .eq("id", box.id)
      )
    );
  }

  if (params.reservation_id) {
    const { data: res } = await supabase
      .from("reservations")
      .select("paid_amount")
      .eq("id", params.reservation_id)
      .single();
    if (res) {
      await supabase
        .from("reservations")
        .update({ paid_amount: Number(res.paid_amount) + Number(params.amount), updated_at: new Date().toISOString() })
        .eq("id", params.reservation_id);
    }
  }

  if (params.sales_invoice_id) {
    const { data: inv } = await supabase
      .from("sales_invoices")
      .select("paid_amount")
      .eq("id", params.sales_invoice_id)
      .single();
    if (inv) {
      await supabase
        .from("sales_invoices")
        .update({ paid_amount: Number(inv.paid_amount) + Number(params.amount), updated_at: new Date().toISOString() })
        .eq("id", params.sales_invoice_id);
    }
  }

  if (params.customer_id) {
    const { data: cust } = await supabase
      .from("customers")
      .select("current_balance")
      .eq("id", params.customer_id)
      .single();
    if (cust) {
      await supabase
        .from("customers")
        .update({ current_balance: Number(cust.current_balance) - Number(params.amount), updated_at: new Date().toISOString() })
        .eq("id", params.customer_id);
    }
  }
}

/**
 * Req #9: Accountant/Admin reviews pending transfer proof photos and confirms or rejects receipt.
 */
export async function verifyReceiptTransferAction(params: {
  receiptId: string;
  decision: "APPROVED" | "REJECTED";
  reviewNote?: string;
}): Promise<ActionResult<{ result: unknown }>> {
  try {
    const parsedId = z.string().uuid("معرف السند غير صحيح.").safeParse(params.receiptId);
    if (!parsedId.success) {
      return { success: false, message: "معرف السند غير صحيح." };
    }
    const { supabase, profile } = await getAuthenticatedProfile();
    const { data, error } = await supabase.rpc("rpc_review_receipt_transfer", {
      p_receipt_id: parsedId.data,
      p_reviewed_by: profile.id,
      p_decision: params.decision,
      p_review_note: params.reviewNote?.trim() || null,
    });
    if (error) {
      return { success: false, message: toArabicActionError(error, "فشلت مراجعة التحويل.") };
    }

    revalidatePath("/finance");
    revalidatePath("/customers");
    revalidatePath("/quotes");
    revalidatePath("/sales");
    return { success: true, result: data };
  } catch (err) {
    return { success: false, message: toArabicActionError(err, "تعذر مراجعة التحويل.") };
  }
}

const PaymentVoucherSchema = z.object({
  organization_id: z.string().uuid("معرف المؤسسة غير صحيح."),
  cashbox_id: z.string().uuid("يجب اختيار الخزينة أو البنك."),
  supplier_id: z.string().uuid("يجب اختيار المورد."),
  payment_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "تاريخ السند غير صحيح."),
  amount: z.number().positive("المبلغ يجب أن يكون أكبر من الصفر."),
  payment_method: z.string().default("CASH"),
  direction: z.enum(["PAYMENT", "REFUND"]).default("PAYMENT"),
  notes: z.string().trim().min(2, "بيان الحركة وملاحظات السند مطلوبة."),
});

export type PaymentVoucherInput = z.input<typeof PaymentVoucherSchema>;

export async function createPaymentVoucherAction(
  input: PaymentVoucherInput
): Promise<ActionResult<{ voucherId: string; paymentNumber: string; direction: "PAYMENT" | "REFUND" }>> {
  const parsed = PaymentVoucherSchema.safeParse(input);
  if (!parsed.success) {
    return {
      success: false,
      message: getValidationMessage(parsed.error.issues, "يرجى مراجعة بيانات سند المورد."),
    };
  }
  try {
    const validated = parsed.data;
    const { supabase, profile } = await getAuthenticatedProfile();

    if (validated.organization_id !== profile.organization_id) {
      return { success: false, message: "لا يمكن إنشاء سند لمؤسسة أخرى." };
    }
    if (!hasPermission(profile, "finance_payment")) {
      return { success: false, message: "ليس لديك صلاحية تنفيذ سندات صرف واسترداد الموردين." };
    }

    if (validated.direction === "PAYMENT") {
      const { data: box, error: boxErr } = await supabase
        .from("cashboxes")
        .select("name_ar, current_balance")
        .eq("id", validated.cashbox_id)
        .eq("organization_id", profile.organization_id)
        .single();
      if (boxErr || !box) {
        return { success: false, message: "الخزينة أو البنك المحدد غير موجود بالمؤسسة الحالية." };
      }
      if (Number(box.current_balance || 0) < validated.amount) {
        return {
          success: false,
          message: `رصيد "${box.name_ar}" المتاح (${Number(box.current_balance || 0).toFixed(2)} ج.م.) لا يكفي لصرف مبلغ (${validated.amount.toFixed(2)} ج.م.).`,
        };
      }
    }

    const { data, error } = await supabase.rpc("rpc_create_payment_voucher", {
      p_org_id: validated.organization_id,
      p_cashbox_id: validated.cashbox_id,
      p_supplier_id: validated.supplier_id,
      p_payment_date: validated.payment_date,
      p_amount: validated.amount,
      p_payment_method: validated.payment_method,
      p_direction: validated.direction,
      p_notes: validated.notes,
      p_paid_by: profile.id,
    });

    if (error || !data) {
      return { success: false, message: toArabicActionError(error, "فشل حفظ حركة المورد المالية.") };
    }

    revalidatePath("/finance");
    revalidatePath("/suppliers");
    revalidatePath("/reports");
    revalidatePath("/");

    await supabase.from("audit_logs").insert({
      organization_id: profile.organization_id,
      user_id: profile.id,
      action: "CREATE_PAYMENT_VOUCHER",
      entity_name: "payments",
      entity_id: String((data as any).id || validated.supplier_id),
      new_values: {
        payment_number: String((data as any).payment_number || ""),
        supplier_id: validated.supplier_id,
        direction: validated.direction,
        amount: validated.amount,
        cashbox_id: validated.cashbox_id,
        notes: validated.notes,
      },
    });
    return {
      success: true,
      voucherId: String((data as any).id || ""),
      paymentNumber: String((data as any).payment_number || ""),
      direction: validated.direction,
    };
  } catch (err) {
    return { success: false, message: toArabicActionError(err, "تعذر تسجيل سند المورد. تحقق من البيانات وحاول مرة أخرى.") };
  }
}


const ExpenseSchema = z.object({
  branch_id: z.string({ required_error: "يجب تحديد الفرع.", invalid_type_error: "يجب تحديد الفرع." }).uuid("معرف الفرع غير صحيح."),
  cashbox_id: z.string({ required_error: "يجب تحديد الخزينة.", invalid_type_error: "يجب تحديد الخزينة." }).uuid("معرف الخزينة غير صحيح."),
  category: z.string({ required_error: "يجب تحديد تصنيف المصروف." }).min(2, "تصنيف المصروف يجب أن يكون حرفين على الأقل."),
  amount: z.number({ required_error: "يجب إدخال قيمة المصروف.", invalid_type_error: "قيمة المصروف غير صالحة." }).positive("قيمة المصروف يجب أن تكون أكبر من الصفر."),
  expense_date: z.string({ required_error: "يجب تحديد تاريخ المصروف.", invalid_type_error: "يجب تحديد تاريخ المصروف." }).regex(/^\d{4}-\d{2}-\d{2}$/, "تاريخ المصروف غير صحيح."),
  paid_to: z.string().optional(),
  notes: z.string().optional(),
  receipt_image_url: z.string().nullable().optional(),
});

export async function createExpenseAction(
  input: z.input<typeof ExpenseSchema>
): Promise<ActionResult<{ expense: unknown }>> {
  const parsed = ExpenseSchema.safeParse(input ?? {});
  if (!parsed.success) {
    return {
      success: false,
      message: getValidationMessage(parsed.error.issues, "يرجى مراجعة بيانات المصروف."),
    };
  }
  try {
    const validated = parsed.data;
    const { supabase, profile } = await getAuthenticatedProfile();

    if (!hasPermission(profile, "finance_payment")) {
      return { success: false, message: "ليس لديك صلاحية تسجيل المصروفات وسندات الصرف." };
    }

    const { data: box, error: boxErr } = await supabase
      .from("cashboxes")
      .select("name_ar, current_balance")
      .eq("id", validated.cashbox_id)
      .eq("organization_id", profile.organization_id)
      .single();

    if (boxErr || !box) {
      return { success: false, message: "الخزينة المحددة غير موجودة بالمؤسسة الحالية." };
    }
    if (Number(box.current_balance) < validated.amount) {
      return {
        success: false,
        message: `رصيد "${box.name_ar}" المتاح (${Number(box.current_balance || 0).toFixed(2)} ج.م.) لا يكفي لتغطية هذا المصروف (${validated.amount.toFixed(2)} ج.م.).`,
      };
    }

    const { data: exp, error } = await supabase
      .from("expenses")
      .insert({
        organization_id: profile.organization_id,
        branch_id: validated.branch_id,
        cashbox_id: validated.cashbox_id,
        category: validated.category,
        amount: validated.amount,
        expense_date: validated.expense_date,
        paid_to: validated.paid_to || null,
        notes: validated.notes || null,
        receipt_image_url: validated.receipt_image_url || null,
        created_by: profile.id,
      })
      .select("*")
      .single();

    if (error || !exp) {
      return { success: false, message: toArabicActionError(error, "فشل تسجيل المصروف.") };
    }

    const EXPENSE_CATEGORY_AR: Record<string, string> = {
      RENT: "إيجار مخازن ومقرات",
      UTILITIES: "كهرباء ومياه ومرافق",
      MAINTENANCE: "صيانة شاحنات ومعدات",
      SALARIES: "رواتب وعمالة",
      BUFFET: "بوفيه وضيافة",
      GENERAL: "مصروفات عامة",
    };
    const categoryLabelAr = EXPENSE_CATEGORY_AR[validated.category] || validated.category;

    await supabase.from("cash_movements").insert({
      organization_id: profile.organization_id,
      cashbox_id: validated.cashbox_id,
      movement_type: "PAYMENT",
      amount: validated.amount,
      source_doc_type: "EXPENSE",
      source_doc_id: exp.id,
      notes: `مصروف (${categoryLabelAr}): ${validated.notes || validated.paid_to || ""}`,
      created_by: profile.id,
    });

    await supabase.from("audit_logs").insert({
      organization_id: profile.organization_id,
      user_id: profile.id,
      action: "CREATE_EXPENSE",
      entity_name: "expenses",
      entity_id: exp.id,
      new_values: {
        category: categoryLabelAr,
        amount: validated.amount,
        cashbox_id: validated.cashbox_id,
        paid_to: validated.paid_to || null,
      },
    });

    await supabase
      .from("cashboxes")
      .update({ current_balance: Number(box.current_balance) - validated.amount })
      .eq("id", validated.cashbox_id);

    try {
      revalidatePath("/expenses");
      revalidatePath("/finance");
      revalidatePath("/reports");
      revalidatePath("/");
    } catch {
      // ignore revalidation errors in non-request contexts
    }
    return { success: true, expense: exp };
  } catch (err) {
    return { success: false, message: toArabicActionError(err, "تعذر تسجيل المصروف. تحقق من البيانات وحاول مرة أخرى.") };
  }
}

export async function cancelExpenseAction(
  expenseId: string,
  reason: string
): Promise<ActionResult<{ data: unknown }>> {
  const parsedId = z.string().uuid("معرف المصروف غير صحيح.").safeParse(expenseId);
  const parsedReason = z.string().trim().min(3, "سبب إلغاء المصروف مطلوب (3 أحرف على الأقل).").safeParse(reason);
  if (!parsedId.success) return { success: false, message: "معرف المصروف غير صحيح." };
  if (!parsedReason.success) return { success: false, message: "سبب إلغاء المصروف مطلوب (3 أحرف على الأقل)." };

  try {
    const { supabase, profile } = await getAuthenticatedProfile();
    if (!hasPermission(profile, "finance_payment")) {
      return { success: false, message: "ليس لديك صلاحية إلغاء المصروفات." };
    }

    const { data, error } = await supabase.rpc("rpc_cancel_expense", {
      p_expense_id: parsedId.data,
      p_reason: parsedReason.data,
    });
    if (error) {
      return { success: false, message: toArabicActionError(error, "تعذر إلغاء المصروف.") };
    }

    await supabase.from("audit_logs").insert({
      organization_id: profile.organization_id,
      user_id: profile.id,
      action: "CANCEL_EXPENSE",
      entity_name: "expenses",
      entity_id: parsedId.data,
      new_values: { reason: parsedReason.data, status: "CANCELLED" },
    });

    revalidatePath("/expenses");
    revalidatePath("/finance");
    revalidatePath("/reports");
    revalidatePath("/");
    return { success: true, data };
  } catch (err) {
    return { success: false, message: toArabicActionError(err, "تعذر إلغاء المصروف.") };
  }
}
