"use server";

import { z } from "zod";
import { getAuthenticatedProfile, hasPermission } from "@/lib/supabase/auth";
import { revalidatePath } from "next/cache";

const SalesLineItemSchema = z.object({
  product_id: z.string().uuid("معرف الصنف غير صحيح"),
  entered_quantity: z.number().positive("الكمية يجب أن تكون أكبر من الصفر"),
  entered_unit_id: z.string().uuid("معرف الوحدة غير صحيح"),
  conversion_factor: z.number().positive().default(1),
  base_quantity: z.number().positive().optional(),
  unit_price: z.number().min(0, "سعر البيع لا يمكن أن يكون سالباً"),
  line_discount: z.number().min(0).default(0),
  bars_count: z.number().int().min(0).nullable().optional(),
  weight_kg: z.number().min(0).nullable().optional(),
  is_scrap: z.boolean().default(false),
  scrap_reason: z.string().nullable().optional(),
  custom_price_override: z.boolean().default(false),
  source_reservation_line_id: z.string().uuid().nullable().optional(),
});

const CreateSalesInvoiceSchema = z.object({
  organization_id: z.string().uuid(),
  branch_id: z.string().uuid(),
  warehouse_id: z.string().uuid(),
  customer_id: z.string().uuid().nullable().optional(),
  sub_customer_id: z.string().uuid().nullable().optional(),
  print_customer_mode: z.enum(["PARENT_ONLY", "PARENT_AND_SUB"]).default("PARENT_AND_SUB"),
  source_reservation_id: z.string().uuid().nullable().optional(),
  payment_method_id: z.string().uuid().nullable().optional(),
  is_direct_dropship: z.boolean().default(false),
  invoice_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "تاريخ الفاتورة غير صحيح"),
  payment_type: z.enum(["CASH", "CREDIT", "SPLIT"]),
  discount_amount: z.number().min(0).default(0),
  paid_amount: z.number().min(0).default(0),
  freight_charge: z.number().min(0).default(0),
  notes: z.string().optional(),
  lines: z.array(SalesLineItemSchema).min(1, "يجب إضافة بند واحد على الأقل في الفاتورة"),
});

export type CreateSalesInvoiceInput = z.input<typeof CreateSalesInvoiceSchema>;

/**
 * Resolves effective billing customer (Parent if sub-customer selected) and validates discount & credit caps.
 */
async function resolveCustomerHierarchyAndValidate(
  supabase: any,
  orgId: string,
  customerId?: string | null,
  subCustomerId?: string | null,
  newRemainingBalance = 0
) {
  let billingCustomerId = customerId || null;
  let actualSubId = subCustomerId || null;

  if (actualSubId) {
    const { data: sub } = await supabase
      .from("customers")
      .select("id, parent_customer_id, sub_credit_limit, is_active")
      .eq("id", actualSubId)
      .eq("organization_id", orgId)
      .single();

    if (!sub || !sub.is_active) {
      throw new Error("العميل الفرعي غير موجود أو موقوف عن السحب");
    }
    if (sub.parent_customer_id) {
      billingCustomerId = sub.parent_customer_id;
    }
    if (sub.sub_credit_limit > 0 && newRemainingBalance > sub.sub_credit_limit) {
      throw new Error(
        `المبلغ الآجل (${newRemainingBalance} ج.م) يتجاوز السقف المسموح للعميل الفرعي (${sub.sub_credit_limit} ج.م)`
      );
    }
  } else if (billingCustomerId) {
    // Check if the chosen customer itself has a parent_customer_id
    const { data: cust } = await supabase
      .from("customers")
      .select("id, parent_customer_id, sub_credit_limit, credit_limit, current_balance, is_active")
      .eq("id", billingCustomerId)
      .eq("organization_id", orgId)
      .single();

    if (cust?.parent_customer_id) {
      actualSubId = cust.id;
      billingCustomerId = cust.parent_customer_id;
      if (cust.sub_credit_limit > 0 && newRemainingBalance > cust.sub_credit_limit) {
        throw new Error(
          `المبلغ يتجاوز السقف المسموح للعميل الفرعي (${cust.sub_credit_limit} ج.م)`
        );
      }
    }
  }

  return { billingCustomerId, actualSubId };
}

/**
 * Creates a draft sales invoice with dual units, scrap lines, reservation links, and parent-child billing.
 */
export async function createSalesInvoiceDraft(input: CreateSalesInvoiceInput) {
  const validated = CreateSalesInvoiceSchema.parse(input);
  const { supabase, profile } = await getAuthenticatedProfile();

  if (validated.organization_id !== profile.organization_id) {
    throw new Error("لا يمكن إنشاء فاتورة لمؤسسة أخرى");
  }
  if (!hasPermission(profile, "sales_create")) {
    throw new Error("ليس لديك صلاحية إنشاء فواتير بيع");
  }

  const productIds = validated.lines.map((l) => l.product_id);
  const { data: products, error: prodErr } = await supabase
    .from("products")
    .select("id, name_ar, base_unit_id, replacement_cost")
    .in("id", productIds);

  if (prodErr || !products) {
    throw new Error("فشل استرجاع بيانات الأصناف المحددة من قاعدة البيانات");
  }
  const productMap = new Map(products.map((p) => [p.id, p]));

  let subtotal = 0;
  let totalLineDiscounts = 0;
  const processedLines = validated.lines.map((line) => {
    const prod = productMap.get(line.product_id);
    if (!prod) throw new Error(`الصنف غير موجود: ${line.product_id}`);

    if (line.is_scrap && line.custom_price_override && !hasPermission(profile, "scrap_custom_price")) {
      throw new Error("تحديد سعر مخصص للتوالف يتطلب صلاحية الإدارة أو المسؤول المختص");
    }

    const convFactor = line.conversion_factor || 1.0;
    const baseQty = line.base_quantity || Number((line.entered_quantity * convFactor).toFixed(3));
    const lineGross = line.entered_quantity * line.unit_price;
    const lineTotal = Number((lineGross - (line.line_discount || 0)).toFixed(2));
    subtotal += lineTotal;
    totalLineDiscounts += line.line_discount || 0;

    return {
      product_id: line.product_id,
      product_name_snap: prod.name_ar + (line.is_scrap ? " [تالف / فرز تاني]" : ""),
      entered_quantity: line.entered_quantity,
      entered_unit_id: line.entered_unit_id,
      conversion_factor: convFactor,
      base_quantity: baseQty,
      unit_price_snap: line.unit_price,
      line_discount: line.line_discount || 0,
      total_line_amount: lineTotal,
      historical_cogs: 0,
      bars_count: line.bars_count ?? null,
      weight_kg: line.weight_kg ?? null,
      is_scrap: line.is_scrap || false,
      scrap_reason: line.scrap_reason || null,
      custom_price_override: line.custom_price_override || false,
      source_reservation_line_id: line.source_reservation_line_id || null,
      is_superseded: false,
    };
  });

  const totalAmount = Math.max(
    0,
    Number((subtotal - (validated.discount_amount || 0) + (validated.freight_charge || 0)).toFixed(2))
  );

  // Enforce employee max discount %
  const totalDiscount = totalLineDiscounts + (validated.discount_amount || 0);
  const grossBeforeDiscount = subtotal + totalLineDiscounts;
  if (totalDiscount > 0 && grossBeforeDiscount > 0 && profile.role_code !== "ADMIN") {
    const discountPct = (totalDiscount / grossBeforeDiscount) * 100;
    if (discountPct > (profile.max_discount_pct || 0) && !hasPermission(profile, "sales_discount")) {
      throw new Error(
        `الخصم (${discountPct.toFixed(1)}%) يتجاوز الحد الأقصى المسموح لحسابك (${profile.max_discount_pct}%)`
      );
    }
  }

  const remaining = Math.max(0, totalAmount - (validated.paid_amount || 0));
  const { billingCustomerId, actualSubId } = await resolveCustomerHierarchyAndValidate(
    supabase,
    validated.organization_id,
    validated.customer_id,
    validated.sub_customer_id,
    remaining
  );

  const { data: nextNum } = await supabase.rpc("get_next_document_number", {
    p_org_id: validated.organization_id,
    p_doc_type: "INV",
    p_prefix: "INV",
  });
  const invoiceNumber = nextNum || `INV-${Date.now()}`;

  const { data: invoice, error: invErr } = await supabase
    .from("sales_invoices")
    .insert({
      organization_id: validated.organization_id,
      branch_id: validated.branch_id,
      warehouse_id: validated.warehouse_id,
      invoice_number: invoiceNumber,
      customer_id: billingCustomerId,
      sub_customer_id: actualSubId,
      print_customer_mode: validated.print_customer_mode,
      source_reservation_id: validated.source_reservation_id || null,
      payment_method_id: validated.payment_method_id || null,
      is_direct_dropship: validated.is_direct_dropship,
      invoice_date: validated.invoice_date,
      status: "DRAFT",
      payment_type: validated.payment_type,
      subtotal,
      discount_amount: validated.discount_amount || 0,
      freight_charge: validated.freight_charge || 0,
      total_amount: totalAmount,
      paid_amount: validated.paid_amount || 0,
      notes: validated.notes || null,
      created_by: profile.id,
    })
    .select("id, invoice_number, qr_token")
    .single();

  if (invErr || !invoice) {
    throw new Error(`فشل إنشاء رأس الفاتورة: ${invErr?.message}`);
  }

  const linesToInsert = processedLines.map((l) => ({
    sales_invoice_id: invoice.id,
    ...l,
  }));

  const { error: linesErr } = await supabase.from("sales_invoice_lines").insert(linesToInsert);
  if (linesErr) {
    throw new Error(`فشل إضافة بنود الفاتورة: ${linesErr.message}`);
  }

  revalidatePath("/sales");
  revalidatePath("/quotes");
  return { success: true, invoiceId: invoice.id, invoiceNumber: invoice.invoice_number, qrToken: invoice.qr_token };
}

/**
 * Approves a draft invoice atomically (COGS, stock deduction, reservation fulfillment, customer ledger).
 */
export async function approveSalesInvoice(invoiceId: string) {
  const { supabase, profile } = await getAuthenticatedProfile();
  if (!hasPermission(profile, "sales_approve")) {
    throw new Error("ليس لديك صلاحية اعتماد الفواتير وصرف المخزون");
  }

  const { data, error } = await supabase.rpc("rpc_approve_sales_invoice_secure", {
    p_invoice_id: invoiceId,
    p_approved_by: profile.id,
  });

  if (error) {
    throw new Error(`فشل اعتماد الفاتورة: ${error.message}`);
  }

  revalidatePath("/sales");
  revalidatePath("/inventory");
  revalidatePath("/customers");
  revalidatePath("/finance");
  revalidatePath("/quotes");
  revalidatePath("/reports");
  revalidatePath("/");

  return { success: true, result: data };
}

const EditInvoiceSchema = z.object({
  invoice_id: z.string().uuid(),
  edit_reason: z.string().min(2, "يجب كتابة سبب تعديل الفاتورة للرقابة"),
  customer_id: z.string().uuid().nullable().optional(),
  sub_customer_id: z.string().uuid().nullable().optional(),
  warehouse_id: z.string().uuid(),
  invoice_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  payment_type: z.enum(["CASH", "CREDIT", "SPLIT"]),
  discount_amount: z.number().min(0).default(0),
  freight_charge: z.number().min(0).default(0),
  paid_amount: z.number().min(0).default(0),
  notes: z.string().optional(),
  lines: z.array(SalesLineItemSchema).min(1),
});

/**
 * Req #7: Edit ANY sales invoice (Draft or Approved) with compensating stock/financial delta + audit snapshot.
 */
export async function editSalesInvoiceAction(input: z.input<typeof EditInvoiceSchema>) {
  const validated = EditInvoiceSchema.parse(input);
  const { supabase, profile } = await getAuthenticatedProfile();

  if (!hasPermission(profile, "sales_edit")) {
    throw new Error("ليس لديك صلاحية تعديل الفواتير");
  }

  const remaining = Math.max(
    0,
    validated.lines.reduce((s, l) => s + (l.entered_quantity * l.unit_price - (l.line_discount || 0)), 0) -
      validated.discount_amount +
      validated.freight_charge -
      validated.paid_amount
  );

  const { billingCustomerId, actualSubId } = await resolveCustomerHierarchyAndValidate(
    supabase,
    profile.organization_id,
    validated.customer_id,
    validated.sub_customer_id,
    remaining
  );

  const rpcLines = validated.lines.map((l) => {
    const conv = l.conversion_factor || 1;
    const baseQty = l.base_quantity || Number((l.entered_quantity * conv).toFixed(3));
    return {
      product_id: l.product_id,
      entered_quantity: l.entered_quantity,
      entered_unit_id: l.entered_unit_id,
      conversion_factor: conv,
      base_quantity: baseQty,
      unit_price_snap: l.unit_price,
      line_discount: l.line_discount || 0,
      total_line_amount: Number((l.entered_quantity * l.unit_price - (l.line_discount || 0)).toFixed(2)),
      bars_count: l.bars_count ?? null,
      weight_kg: l.weight_kg ?? null,
      is_scrap: l.is_scrap || false,
      scrap_reason: l.scrap_reason || null,
      custom_price_override: l.custom_price_override || false,
    };
  });

  const { data, error } = await supabase.rpc("rpc_edit_sales_invoice", {
    p_invoice_id: validated.invoice_id,
    p_edited_by: profile.id,
    p_edit_reason: validated.edit_reason,
    p_customer_id: billingCustomerId,
    p_sub_customer_id: actualSubId,
    p_warehouse_id: validated.warehouse_id,
    p_invoice_date: validated.invoice_date,
    p_payment_type: validated.payment_type,
    p_discount_amount: validated.discount_amount,
    p_freight_charge: validated.freight_charge,
    p_paid_amount: validated.paid_amount,
    p_notes: validated.notes || null,
    p_lines: rpcLines,
  });

  if (error) {
    throw new Error(`فشل تعديل الفاتورة: ${error.message}`);
  }

  revalidatePath("/sales");
  revalidatePath(`/sales/${validated.invoice_id}`);
  revalidatePath("/inventory");
  revalidatePath("/customers");
  revalidatePath("/finance");
  revalidatePath("/activity");
  revalidatePath("/reports");
  return { success: true, result: data };
}

/**
 * Req #5: Cancel an invoice cleanly with reason & audit trail.
 */
export async function cancelSalesInvoiceAction(params: {
  invoiceId: string;
  reason: string;
  refundCash?: boolean;
}) {
  const { supabase, profile } = await getAuthenticatedProfile();
  if (!hasPermission(profile, "sales_cancel")) {
    throw new Error("ليس لديك صلاحية إلغاء الفواتير");
  }

  const { data, error } = await supabase.rpc("rpc_cancel_sales_invoice", {
    p_invoice_id: params.invoiceId,
    p_cancelled_by: profile.id,
    p_reason: params.reason || "إلغاء بناءً على طلب الإدارة",
    p_refund_cash: Boolean(params.refundCash),
  });

  if (error) {
    throw new Error(`فشل إلغاء الفاتورة: ${error.message}`);
  }

  revalidatePath("/sales");
  revalidatePath("/inventory");
  revalidatePath("/customers");
  revalidatePath("/finance");
  revalidatePath("/activity");
  revalidatePath("/reports");
  return { success: true, result: data };
}

// ============================================================================
// RESERVATIONS (NON-DEDUCTING STOCK) & QR RECEIPTS (Req #3, #5, #8)
// ============================================================================
const CreateReservationSchema = z.object({
  organization_id: z.string().uuid(),
  branch_id: z.string().uuid(),
  warehouse_id: z.string().uuid(),
  customer_id: z.string().uuid("يجب تحديد العميل للحجز"),
  sub_customer_id: z.string().uuid().nullable().optional(),
  reservation_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  expiry_date: z.string().nullable().optional(),
  discount_amount: z.number().min(0).default(0),
  freight_charge: z.number().min(0).default(0),
  paid_amount: z.number().min(0).default(0),
  notes: z.string().optional(),
  lines: z.array(SalesLineItemSchema).min(1),
});

/**
 * Req #8: Creates a reservation that strictly does NOT deduct physical stock until converted to a sales invoice!
 */
export async function createReservationAction(input: z.input<typeof CreateReservationSchema>) {
  const validated = CreateReservationSchema.parse(input);
  const { supabase, profile } = await getAuthenticatedProfile();

  const productIds = validated.lines.map((l) => l.product_id);
  const { data: products } = await supabase
    .from("products")
    .select("id, name_ar")
    .in("id", productIds);
  const productMap = new Map((products || []).map((p) => [p.id, p.name_ar]));

  let subtotal = 0;
  const linesToInsert = validated.lines.map((line) => {
    const conv = line.conversion_factor || 1;
    const baseQty = line.base_quantity || Number((line.entered_quantity * conv).toFixed(3));
    const lineTotal = Number((line.entered_quantity * line.unit_price - (line.line_discount || 0)).toFixed(2));
    subtotal += lineTotal;
    return {
      product_id: line.product_id,
      product_name_snap: (productMap.get(line.product_id) || "صنف") + (line.is_scrap ? " [تالف]" : ""),
      entered_quantity: line.entered_quantity,
      entered_unit_id: line.entered_unit_id,
      conversion_factor: conv,
      base_quantity: baseQty,
      fulfilled_base_qty: 0,
      bars_count: line.bars_count ?? null,
      weight_kg: line.weight_kg ?? null,
      unit_price_snap: line.unit_price,
      line_discount: line.line_discount || 0,
      total_line_amount: lineTotal,
      is_scrap: line.is_scrap || false,
      scrap_reason: line.scrap_reason || null,
    };
  });

  const totalAmount = Math.max(0, Number((subtotal - validated.discount_amount + validated.freight_charge).toFixed(2)));
  const { billingCustomerId, actualSubId } = await resolveCustomerHierarchyAndValidate(
    supabase,
    validated.organization_id,
    validated.customer_id,
    validated.sub_customer_id,
    0
  );

  const { data: nextNum } = await supabase.rpc("get_next_document_number", {
    p_org_id: validated.organization_id,
    p_doc_type: "RES",
    p_prefix: "RES",
  });
  const resNumber = nextNum || `RES-${Date.now()}`;

  const { data: reservation, error: resErr } = await supabase
    .from("reservations")
    .insert({
      organization_id: validated.organization_id,
      branch_id: validated.branch_id,
      warehouse_id: validated.warehouse_id,
      reservation_number: resNumber,
      customer_id: billingCustomerId,
      sub_customer_id: actualSubId,
      reservation_date: validated.reservation_date,
      expiry_date: validated.expiry_date || null,
      status: "RESERVED",
      subtotal,
      discount_amount: validated.discount_amount,
      freight_charge: validated.freight_charge,
      total_amount: totalAmount,
      paid_amount: validated.paid_amount,
      notes: validated.notes || null,
      created_by: profile.id,
    })
    .select("id, reservation_number, qr_token")
    .single();

  if (resErr || !reservation) {
    throw new Error(`فشل تسجيل الحجز: ${resErr?.message}`);
  }

  const { error: lineErr } = await supabase.from("reservation_lines").insert(
    linesToInsert.map((l) => ({ reservation_id: reservation.id, ...l }))
  );
  if (lineErr) {
    throw new Error(`فشل حفظ أصناف الحجز: ${lineErr.message}`);
  }

  // Note: Notice ZERO writes to stock_movements or inventory_cost_layers!
  await supabase.from("audit_logs").insert({
    organization_id: validated.organization_id,
    user_id: profile.id,
    action: "CREATE_RESERVATION",
    entity_name: "reservations",
    entity_id: reservation.id,
    new_values: { reservation_number: reservation.reservation_number, total_amount: totalAmount, stock_deducted: false },
  });

  revalidatePath("/quotes");
  revalidatePath("/inventory");
  return { success: true, reservation };
}

export async function cancelReservationAction(params: {
  reservationId: string;
  reason: string;
  refundMode: "CREDIT_CUSTOMER" | "REFUND_CASH" | "NONE";
}) {
  const { supabase, profile } = await getAuthenticatedProfile();
  if (!hasPermission(profile, "sales_cancel")) {
    throw new Error("ليس لديك صلاحية إلغاء الحجوزات");
  }

  const { data: res, error: fetchErr } = await supabase
    .from("reservations")
    .select("*")
    .eq("id", params.reservationId)
    .eq("organization_id", profile.organization_id)
    .single();

  if (fetchErr || !res) throw new Error("الحجز غير موجود");
  if (res.status === "CANCELLED") throw new Error("الحجز ملغى بالفعل");

  await supabase
    .from("reservations")
    .update({
      status: "CANCELLED",
      cancel_reason: params.reason,
      cancelled_by: profile.id,
      cancelled_at: new Date().toISOString(),
      refund_mode: params.refundMode,
      updated_at: new Date().toISOString(),
    })
    .eq("id", params.reservationId);

  await supabase.from("audit_logs").insert({
    organization_id: profile.organization_id,
    user_id: profile.id,
    action: "CANCEL_RESERVATION",
    entity_name: "reservations",
    entity_id: params.reservationId,
    new_values: { reason: params.reason, refundMode: params.refundMode },
  });

  revalidatePath("/quotes");
  revalidatePath(`/reservations/${params.reservationId}`);
  return { success: true };
}
