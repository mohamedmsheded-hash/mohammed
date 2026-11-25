"use server";

import { z } from "zod";
import { getAuthenticatedProfile, hasPermission } from "@/lib/supabase/auth";
import { revalidatePath } from "next/cache";

const PaymentMethodSchema = z.object({
  id: z.string().uuid().optional(),
  code: z.string().trim().min(2),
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
export async function savePaymentMethodAction(input: z.input<typeof PaymentMethodSchema>) {
  const validated = PaymentMethodSchema.parse(input);
  const { supabase, profile } = await getAuthenticatedProfile();

  if (!hasPermission(profile, "admin_system_settings") && !hasPermission(profile, "finance_receipt")) {
    throw new Error("ليس لديك صلاحية إدارة طرق الدفع");
  }

  const row = {
    organization_id: profile.organization_id,
    code: validated.code.toUpperCase().replace(/\s+/g, "_"),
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
  if (error) throw new Error(`فشل حفظ طريقة الدفع: ${error.message}`);

  revalidatePath("/settings");
  revalidatePath("/finance");
  revalidatePath("/sales/new");
  return { success: true, paymentMethod: data };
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
  organization_id: z.string().uuid(),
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
export async function createReceiptVoucherAction(input: ReceiptVoucherInput) {
  const validated = ReceiptVoucherSchema.parse(input);
  const { supabase, profile } = await getAuthenticatedProfile();

  if (validated.organization_id !== profile.organization_id) {
    throw new Error("لا يمكن إنشاء سند لمؤسسة أخرى");
  }
  if (!hasPermission(profile, "finance_receipt")) {
    throw new Error("ليس لديك صلاحية إصدار سندات قبض");
  }

  const { data: nextNum } = await supabase.rpc("get_next_document_number", {
    p_org_id: validated.organization_id,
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
      organization_id: validated.organization_id,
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
    throw new Error(`فشل إنشاء سند القبض: ${vchErr?.message}`);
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
      organization_id: validated.organization_id,
      cashbox_id: validated.cashbox_id,
      customer_id: validated.customer_id,
      reservation_id: validated.reservation_id,
      sales_invoice_id: validated.sales_invoice_id,
      amount: validated.amount,
      notes: validated.notes,
      splits: validated.splits,
    });
  }

  revalidatePath("/finance");
  revalidatePath("/customers");
  revalidatePath("/quotes");
  revalidatePath("/sales");
  revalidatePath("/");
  return { success: true, voucherId: voucher.id, receiptNumber: voucher.receipt_number, verificationStatus };
}

async function applyApprovedReceiptLedgers(supabase: any, userId: string, params: any) {
  const splitsToPost =
    params.splits && params.splits.length > 0
      ? params.splits
      : [{ cashbox_id: params.cashbox_id, amount: params.amount }];

  for (const part of splitsToPost) {
    await supabase.from("cash_movements").insert({
      organization_id: params.organization_id,
      cashbox_id: part.cashbox_id,
      movement_type: "RECEIPT",
      amount: part.amount,
      source_doc_type: "RECEIPT_VOUCHER",
      source_doc_id: params.id,
      notes: params.notes || `تحصيل عميل بسند رقم ${params.receipt_number}`,
      created_by: userId,
    });

    const { data: box } = await supabase
      .from("cashboxes")
      .select("current_balance")
      .eq("id", part.cashbox_id)
      .single();

    if (box) {
      await supabase
        .from("cashboxes")
        .update({ current_balance: Number(box.current_balance) + Number(part.amount) })
        .eq("id", part.cashbox_id);
    }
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
}) {
  const { supabase, profile } = await getAuthenticatedProfile();
  if (!hasPermission(profile, "finance_verify_transfers") && !hasPermission(profile, "finance_receipt")) {
    throw new Error("ليس لديك صلاحية اعتماد التحويلات البنكية والإيصالات المصورة");
  }

  const { data: receipt, error } = await supabase
    .from("receipts")
    .select("*, receipt_payment_splits(*)")
    .eq("id", params.receiptId)
    .eq("organization_id", profile.organization_id)
    .single();

  if (error || !receipt) throw new Error("الإيصال غير موجود");
  if (receipt.verification_status !== "PENDING_REVIEW") {
    throw new Error("تمت مراجعة هذا الإيصال مسبقاً");
  }

  await supabase
    .from("receipts")
    .update({
      verification_status: params.decision,
      verified_by: profile.id,
      verified_at: new Date().toISOString(),
      notes: params.reviewNote ? `${receipt.notes || ""} | مراجعة: ${params.reviewNote}` : receipt.notes,
    })
    .eq("id", receipt.id);

  if (params.decision === "APPROVED") {
    await applyApprovedReceiptLedgers(supabase, profile.id, {
      id: receipt.id,
      receipt_number: receipt.receipt_number,
      organization_id: receipt.organization_id,
      cashbox_id: receipt.cashbox_id,
      customer_id: receipt.customer_id,
      reservation_id: receipt.reservation_id,
      sales_invoice_id: receipt.sales_invoice_id,
      amount: receipt.amount,
      notes: receipt.notes,
      splits: receipt.receipt_payment_splits || [],
    });
  }

  await supabase.from("audit_logs").insert({
    organization_id: profile.organization_id,
    user_id: profile.id,
    action: `RECEIPT_VERIFY_${params.decision}`,
    entity_name: "receipts",
    entity_id: receipt.id,
    new_values: { receipt_number: receipt.receipt_number, amount: receipt.amount, review_note: params.reviewNote },
  });

  revalidatePath("/finance");
  revalidatePath("/customers");
  revalidatePath("/quotes");
  revalidatePath("/sales");
  return { success: true };
}

const PaymentVoucherSchema = z.object({
  organization_id: z.string().uuid(),
  cashbox_id: z.string().uuid("يجب اختيار الخزينة"),
  supplier_id: z.string().uuid().nullable().optional(),
  payment_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "تاريخ السند غير صحيح"),
  amount: z.number().positive("المبلغ يجب أن يكون أكبر من الصفر"),
  payment_method: z.string().default("CASH"),
  notes: z.string().min(3, "بيان الصرف وملاحظات الدفع مطلوبة"),
});

export type PaymentVoucherInput = z.input<typeof PaymentVoucherSchema>;

export async function createPaymentVoucherAction(input: PaymentVoucherInput) {
  const validated = PaymentVoucherSchema.parse(input);
  const { supabase, profile } = await getAuthenticatedProfile();

  if (validated.organization_id !== profile.organization_id) {
    throw new Error("لا يمكن إنشاء سند لمؤسسة أخرى");
  }
  if (!hasPermission(profile, "finance_payment")) {
    throw new Error("ليس لديك صلاحية إصدار سندات صرف");
  }

  const { data: box } = await supabase
    .from("cashboxes")
    .select("current_balance")
    .eq("id", validated.cashbox_id)
    .single();

  if (!box || box.current_balance < validated.amount) {
    throw new Error(
      `رصيد الخزينة المتاح (${box?.current_balance || 0} ج.م) أقل من قيمة السند المراد صرفه (${validated.amount} ج.م)`
    );
  }

  const { data: nextNum } = await supabase.rpc("get_next_document_number", {
    p_org_id: validated.organization_id,
    p_doc_type: "PAY",
    p_prefix: "PAY",
  });
  const paymentNumber = nextNum || `PAY-${Date.now()}`;

  const { data: voucher, error: vchErr } = await supabase
    .from("payments")
    .insert({
      organization_id: validated.organization_id,
      cashbox_id: validated.cashbox_id,
      supplier_id: validated.supplier_id || null,
      payment_number: paymentNumber,
      payment_date: validated.payment_date,
      amount: validated.amount,
      payment_method: validated.payment_method,
      notes: validated.notes,
      paid_by: profile.id,
    })
    .select("id, payment_number")
    .single();

  if (vchErr || !voucher) {
    throw new Error(`فشل إنشاء سند الصرف: ${vchErr?.message}`);
  }

  await supabase.from("cash_movements").insert({
    organization_id: validated.organization_id,
    cashbox_id: validated.cashbox_id,
    movement_type: "PAYMENT",
    amount: validated.amount,
    source_doc_type: "PAYMENT_VOUCHER",
    source_doc_id: voucher.id,
    notes: validated.notes,
    created_by: profile.id,
  });

  await supabase
    .from("cashboxes")
    .update({ current_balance: box.current_balance - validated.amount })
    .eq("id", validated.cashbox_id);

  if (validated.supplier_id) {
    const { data: sup } = await supabase
      .from("suppliers")
      .select("current_balance")
      .eq("id", validated.supplier_id)
      .single();

    if (sup) {
      await supabase
        .from("suppliers")
        .update({ current_balance: sup.current_balance - validated.amount })
        .eq("id", validated.supplier_id);
    }
  }

  revalidatePath("/finance");
  revalidatePath("/suppliers");
  revalidatePath("/");
  return { success: true, voucherId: voucher.id, paymentNumber: voucher.payment_number };
}

const CloseSessionSchema = z.object({
  organization_id: z.string().uuid(),
  cashbox_id: z.string().uuid(),
  expected_cash: z.number(),
  actual_cash_counted: z.number().min(0, "المبلغ الفعلي لا يمكن أن يكون سالباً"),
  notes: z.string().optional(),
});

export type CloseSessionInput = z.input<typeof CloseSessionSchema>;

export async function closeCashSessionAction(input: CloseSessionInput) {
  const validated = CloseSessionSchema.parse(input);
  const { supabase, profile } = await getAuthenticatedProfile();

  if (validated.organization_id !== profile.organization_id) {
    throw new Error("لا يمكن إغلاق وردية لمؤسسة أخرى");
  }

  const { error } = await supabase.from("cash_sessions").insert({
    organization_id: validated.organization_id,
    cashbox_id: validated.cashbox_id,
    opened_by: profile.id,
    opened_at: new Date(Date.now() - 28800000).toISOString(),
    opening_cash: validated.expected_cash,
    closed_by: profile.id,
    closed_at: new Date().toISOString(),
    expected_cash: validated.expected_cash,
    actual_cash_counted: validated.actual_cash_counted,
    notes: validated.notes || null,
  });

  if (error) {
    throw new Error(`فشل إغلاق الوردية والمطابقة: ${error.message}`);
  }

  revalidatePath("/finance");
  return { success: true };
}

const ExpenseSchema = z.object({
  branch_id: z.string().uuid(),
  cashbox_id: z.string().uuid(),
  category: z.string().min(2),
  amount: z.number().positive(),
  expense_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  paid_to: z.string().optional(),
  notes: z.string().optional(),
  receipt_image_url: z.string().nullable().optional(),
});

export async function createExpenseAction(input: z.input<typeof ExpenseSchema>) {
  const validated = ExpenseSchema.parse(input);
  const { supabase, profile } = await getAuthenticatedProfile();

  const { data: box } = await supabase.from("cashboxes").select("current_balance").eq("id", validated.cashbox_id).single();
  if (!box || Number(box.current_balance) < validated.amount) {
    throw new Error("رصيد الخزينة لا يكفي لتغطية هذا المصروف");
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

  if (error) throw new Error(`فشل تسجيل المصروف: ${error.message}`);

  await supabase.from("cash_movements").insert({
    organization_id: profile.organization_id,
    cashbox_id: validated.cashbox_id,
    movement_type: "PAYMENT",
    amount: validated.amount,
    source_doc_type: "EXPENSE",
    source_doc_id: exp.id,
    notes: `مصروف (${validated.category}): ${validated.notes || validated.paid_to || ""}`,
    created_by: profile.id,
  });

  await supabase
    .from("cashboxes")
    .update({ current_balance: Number(box.current_balance) - validated.amount })
    .eq("id", validated.cashbox_id);

  revalidatePath("/expenses");
  revalidatePath("/finance");
  revalidatePath("/reports");
  revalidatePath("/");
  return { success: true, expense: exp };
}
