"use server";

import { z } from "zod";
import { getReservationInsertPaidAmount, getReservationInvoicePaidAmount } from "@/lib/reservation-accounting";
import { quantityFitsUnitPrecision } from "@/lib/sales-quantity";
import { calculateVatAmount, resolveEffectiveVatRate, resolveLineVatRate } from "@/lib/sales-tax";
import { getAuthenticatedProfile, hasPermission } from "@/lib/supabase/auth";
import { getValidationMessage, toArabicActionError, type ActionResult } from "@/lib/action-result";
import { revalidatePath } from "next/cache";

const SalesLineItemSchema = z.object({
  product_id: z.string().uuid("معرف الصنف غير صحيح"),
  product_size_id: z.string().uuid().nullable().optional(),
  size_label_snap: z.string().nullable().optional(),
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
  line_notes: z.string().nullable().optional(),
  custom_price_override: z.boolean().default(false),
  source_reservation_line_id: z.string().uuid().nullable().optional(),
});

const CreateSalesInvoiceSchema = z.object({
  organization_id: z.string().uuid().optional(),
  branch_id: z.string().uuid().optional(),
  warehouse_id: z.string({ required_error: "يجب تحديد المخزن." }).uuid("معرف المخزن غير صحيح."),
  customer_id: z.string().uuid().nullable().optional(),
  sub_customer_id: z.string().uuid().nullable().optional(),
  print_customer_mode: z.enum(["PARENT_ONLY", "PARENT_AND_SUB"], {
    errorMap: () => ({ message: "طريقة طباعة بيانات العميل غير صحيحة." }),
  }).default("PARENT_AND_SUB"),
  source_reservation_id: z.string().uuid().nullable().optional(),
  payment_method_id: z.string().uuid().nullable().optional(),
  is_direct_dropship: z.boolean().default(false),
  invoice_date: z.string({ required_error: "تاريخ الفاتورة مطلوب." }).regex(/^\d{4}-\d{2}-\d{2}$/, "تاريخ الفاتورة غير صحيح"),
  payment_type: z.enum(["CASH", "CREDIT", "SPLIT"], {
    errorMap: () => ({ message: "نوع الدفع غير صحيح." }),
  }),
  discount_amount: z.number().min(0).default(0),
  paid_amount: z.number().min(0).default(0),
  freight_charge: z.number().min(0).default(0),
  delivered_by_id: z.string().uuid().nullable().optional(),
  loaded_by_id: z.string().uuid().nullable().optional(),
  carried_by_id: z.string().uuid().nullable().optional(),
  contractor_id: z.string().uuid().nullable().optional(),
  contractor_commission_amount: z.number().min(0).nullable().optional(),
  notes: z.string().optional(),
  lines: z.array(SalesLineItemSchema).min(1, "يجب إضافة بند واحد على الأقل في الفاتورة"),
});

export type CreateSalesInvoiceInput = z.input<typeof CreateSalesInvoiceSchema>;

function approvalFailureMessage(message?: string) {
  const enumLabels: Record<string, string> = {
    APPROVED: "معتمدة",
    CANCELLED: "ملغاة",
    COMPLETED: "مكتملة",
    DRAFT: "مسودة",
    PENDING_REVIEW: "قيد المراجعة",
  };
  const safeMessage = (message || "").replace(/\b(APPROVED|CANCELLED|COMPLETED|DRAFT|PENDING_REVIEW)\b/g, (value) => enumLabels[value]);

  if (/حالتها الحالية.*معتمدة|معتمدة.*بالفعل/i.test(safeMessage)) {
    return "لا يمكن اعتماد الفاتورة مرة أخرى لأنها معتمدة بالفعل.";
  }

  if (/stock|inventory|مخزون|الرصيد|كمية متاحة/i.test(safeMessage)) {
    return "تعذر اعتماد الفاتورة بسبب عدم كفاية المخزون. بقيت المسودة محفوظة؛ راجع الكمية أو المخزن ثم أعد المحاولة، أو ألغِ المسودة بسبب موثق.";
  }

  if (/^[\u0600-\u06FF\s،؛:().\-0-9%]+$/.test(safeMessage.trim())) {
    return `تعذر اعتماد الفاتورة: ${safeMessage}. بقيت المسودة محفوظة؛ صحح البيانات ثم أعد المحاولة أو ألغِها بسبب موثق.`;
  }

  return "تعذر اعتماد الفاتورة بسبب خطأ في الاتصال أو البيانات. بقيت المسودة محفوظة؛ راجعها ثم أعد المحاولة أو ألغِها بسبب موثق.";
}

/**
 * Resolves effective billing customer (Parent if sub-customer selected) and validates discount & credit caps.
 */
async function resolveCustomerHierarchyAndValidate(
  supabase: any,
  orgId: string,
  customerId?: string | null,
  subCustomerId?: string | null,
  newRemainingBalance = 0,
  newTotalAmount = 0,
  invoiceDate = new Date().toISOString().slice(0, 10),
  excludeInvoiceId?: string | null
) {
  let billingCustomerId = customerId || null;
  let actualSubId = subCustomerId || null;

  const validateSubCap = async (subRecord: {
    id: string;
    sub_credit_limit?: number | null;
    sub_period_type?: string | null;
  }) => {
    const cap = Number(subRecord.sub_credit_limit || 0);
    if (cap <= 0) return;

    const periodType = subRecord.sub_period_type === "DAILY" ? "DAILY" : "MONTHLY";
    const startDate = periodType === "DAILY" ? invoiceDate : `${invoiceDate.slice(0, 7)}-01`;
    let query = supabase
      .from("sales_invoices")
      .select("id, total_amount")
      .eq("organization_id", orgId)
      .eq("sub_customer_id", subRecord.id)
      .neq("status", "CANCELLED")
      .gte("invoice_date", startDate)
      .lte("invoice_date", invoiceDate);
    if (excludeInvoiceId) {
      query = query.neq("id", excludeInvoiceId);
    }
    const { data: periodInvoices } = await query;
    const priorTotal = (periodInvoices || []).reduce((sum: number, inv: any) => sum + Number(inv.total_amount || 0), 0);
    const projectedTotal = Number((priorTotal + Math.max(0, newTotalAmount || newRemainingBalance)).toFixed(2));
    if (projectedTotal > cap) {
      const periodLabel = periodType === "DAILY" ? "اليومي" : "الشهري";
      throw new Error(
        `إجمالي مسحوبات العميل الفرعي (${projectedTotal.toFixed(2)} ج.م) يتجاوز السقف ${periodLabel} المسموح (${cap.toFixed(2)} ج.م)`
      );
    }
  };

  if (actualSubId) {
    const { data: sub } = await supabase
      .from("customers")
      .select("id, parent_customer_id, sub_credit_limit, sub_period_type, is_active")
      .eq("id", actualSubId)
      .eq("organization_id", orgId)
      .single();

    if (!sub || !sub.is_active) {
      throw new Error("العميل الفرعي غير موجود أو موقوف عن السحب");
    }
    if (sub.parent_customer_id) {
      billingCustomerId = sub.parent_customer_id;
      const { data: parent } = await supabase
        .from("customers")
        .select("id, credit_limit, current_balance")
        .eq("id", sub.parent_customer_id)
        .eq("organization_id", orgId)
        .single();
      if (parent?.credit_limit > 0 && Number(parent.current_balance || 0) + newRemainingBalance > parent.credit_limit) {
        throw new Error("المبلغ الآجل يتجاوز الحد المسموح للعميل الرئيسي");
      }
    }
    await validateSubCap(sub);
  } else if (billingCustomerId) {
    // Check if the chosen customer itself has a parent_customer_id
    const { data: cust } = await supabase
      .from("customers")
      .select("id, parent_customer_id, sub_credit_limit, sub_period_type, credit_limit, current_balance, is_active")
      .eq("id", billingCustomerId)
      .eq("organization_id", orgId)
      .single();

    if (cust?.parent_customer_id) {
      actualSubId = cust.id;
      billingCustomerId = cust.parent_customer_id;
      const { data: parent } = await supabase
        .from("customers")
        .select("id, credit_limit, current_balance")
        .eq("id", cust.parent_customer_id)
        .eq("organization_id", orgId)
        .single();
      if (parent?.credit_limit > 0 && Number(parent.current_balance || 0) + newRemainingBalance > parent.credit_limit) {
        throw new Error("المبلغ الآجل يتجاوز الحد المسموح للعميل الرئيسي");
      }
      await validateSubCap(cust);
    }
  }

  return { billingCustomerId, actualSubId };
}

/**
 * Creates a draft sales invoice with dual units, scrap lines, reservation links, and parent-child billing.
 */
export async function createSalesInvoiceDraft(
  input: CreateSalesInvoiceInput
): Promise<ActionResult<{ invoiceId: string; invoiceNumber: string; qrToken?: string | null }>> {
  const parsed = CreateSalesInvoiceSchema.safeParse(input ?? {});
  if (!parsed.success) {
    return {
      success: false,
      message: getValidationMessage(parsed.error.issues, "يرجى مراجعة بيانات فاتورة البيع."),
    };
  }

  try {
    const validated = parsed.data;
    const effectivePaidAmountBeforeCap = getReservationInvoicePaidAmount(validated.source_reservation_id, validated.paid_amount);
    const { supabase, profile } = await getAuthenticatedProfile();

    const effectiveOrgId = validated.organization_id || profile.organization_id;
    if (effectiveOrgId !== profile.organization_id) {
      return { success: false, message: "لا يمكن إنشاء فاتورة لمؤسسة أخرى." };
    }
    if (!hasPermission(profile, "sales_create")) {
      return { success: false, message: "ليس لديك صلاحية إنشاء فواتير بيع." };
    }

    const productIds = [...new Set(validated.lines.map((l) => l.product_id))];
    const unitIds = [...new Set(validated.lines.map((line) => line.entered_unit_id))];
    const sizeIds = [...new Set(validated.lines.map((l) => l.product_size_id).filter(Boolean) as string[])];
    const staffIds = [validated.delivered_by_id, validated.loaded_by_id, validated.carried_by_id].filter(Boolean) as string[];

    const [
      branchResult,
      productsResult,
      unitsResult,
      organizationResult,
      warehouseResult,
      sizesResult,
      staffResult,
      contractorResult,
      nextNumResult,
    ] = await Promise.all([
      validated.branch_id || profile.branch_id
        ? Promise.resolve({ data: { id: validated.branch_id || profile.branch_id || "" } })
        : supabase
            .from("branches")
            .select("id")
            .eq("organization_id", effectiveOrgId)
            .eq("is_active", true)
            .order("name_ar")
            .limit(1)
            .maybeSingle(),
      supabase
        .from("products")
        .select("id, name_ar, base_unit_id, replacement_cost, vat_exempt, vat_rate_override")
        .in("id", productIds),
      supabase
        .from("units")
        .select("id, name_ar, decimal_places")
        .in("id", unitIds),
      supabase
        .from("organizations")
        .select("name_ar, tax_number, commercial_reg, settings")
        .eq("id", effectiveOrgId)
        .single(),
      supabase
        .from("warehouses")
        .select("id, name_ar")
        .eq("id", validated.warehouse_id)
        .eq("organization_id", effectiveOrgId)
        .single(),
      sizeIds.length > 0
        ? supabase.from("product_sizes").select("id, size_label").in("id", sizeIds)
        : Promise.resolve({ data: [] as any[] }),
      staffIds.length > 0
        ? supabase.from("profiles").select("id, full_name").in("id", staffIds).eq("organization_id", effectiveOrgId)
        : Promise.resolve({ data: [] as any[] }),
      validated.contractor_id
        ? supabase
            .from("contractors")
            .select("id, name_ar, commission_type, commission_value")
            .eq("id", validated.contractor_id)
            .eq("organization_id", effectiveOrgId)
            .maybeSingle()
        : Promise.resolve({ data: null }),
      supabase.rpc("get_next_document_number", {
        p_org_id: effectiveOrgId,
        p_doc_type: "INV",
        p_prefix: "INV",
      }),
    ]);

    const effectiveBranchId = branchResult.data?.id || "";
    if (!effectiveBranchId) {
      return { success: false, message: "لا يوجد فرع نشط مرتبط بالمؤسسة الحالية." };
    }

    const { data: products, error: prodErr } = productsResult;
    if (prodErr || !products) {
      return { success: false, message: "فشل استرجاع بيانات الأصناف المحددة من قاعدة البيانات." };
    }
    const productMap = new Map(products.map((p) => [p.id, p]));

    const { data: units, error: unitsError } = unitsResult;
    if (unitsError || !units) {
      return { success: false, message: "فشل استرجاع أسماء وحدات القياس لحفظها في الفاتورة." };
    }
    const unitMap = new Map(units.map((unit) => [unit.id, unit]));

    for (const line of validated.lines) {
      const unit = unitMap.get(line.entered_unit_id);
      if (!unit) return { success: false, message: "وحدة القياس المحددة غير موجودة." };
      if (!quantityFitsUnitPrecision(line.entered_quantity, Number(unit.decimal_places))) {
        return { success: false, message: `الكمية بوحدة ${unit.name_ar} يجب أن تحتوي على ${unit.decimal_places} منازل عشرية كحد أقصى.` };
      }
    }

    const { data: organizationSnapshot, error: organizationError } = organizationResult;
    if (organizationError || !organizationSnapshot) {
      return { success: false, message: "فشل استرجاع بيانات المؤسسة لحفظها في الفاتورة." };
    }
    const { data: warehouseSnapshot, error: warehouseError } = warehouseResult;
    if (warehouseError || !warehouseSnapshot) {
      return { success: false, message: "المخزن المحدد غير موجود أو لا يتبع المؤسسة الحالية." };
    }
    const companyVatRate = resolveEffectiveVatRate(organizationSnapshot.settings, validated.invoice_date);

    let subtotal = 0;
    let totalLineDiscounts = 0;
    for (const line of validated.lines) {
      const grossLineAmount = Number((line.entered_quantity * line.unit_price).toFixed(2));
      if (Number(line.line_discount || 0) > grossLineAmount) {
        return { success: false, message: `خصم بند الصنف أكبر من قيمة البند (${grossLineAmount.toFixed(2)} ج.م.).` };
      }
    }

    const sizeNameMap = new Map((sizesResult.data || []).map((s: any) => [s.id, s.size_label]));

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
      const resolvedSizeLabel = line.size_label_snap || (line.product_size_id ? sizeNameMap.get(line.product_size_id) : null) || null;

      return {
        product_id: line.product_id,
        product_size_id: line.product_size_id || null,
        size_label_snap: resolvedSizeLabel,
        product_name_snap: prod.name_ar + (resolvedSizeLabel ? ` (${resolvedSizeLabel})` : "") + (line.is_scrap ? " [تالف / فرز تاني]" : ""),
        unit_name_snap: unitMap.get(line.entered_unit_id)?.name_ar || "",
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
        line_notes: line.line_notes || null,
        custom_price_override: line.custom_price_override || false,
        source_reservation_line_id: line.source_reservation_line_id || null,
        is_superseded: false,
      };
    });

    if (Number(validated.discount_amount || 0) > subtotal) {
      return { success: false, message: `الخصم الإجمالي (${Number(validated.discount_amount).toFixed(2)} ج.م.) أكبر من إجمالي الأصناف (${subtotal.toFixed(2)} ج.م.).` };
    }
    const globalDiscount = Math.max(0, validated.discount_amount || 0);
    const linesWithVat = processedLines.map((line) => {
      const product = productMap.get(line.product_id);
      const discountShare = subtotal > 0
        ? globalDiscount * Math.max(0, line.total_line_amount) / subtotal
        : 0;
      const taxableLineAmount = Math.max(0, line.total_line_amount - discountShare);
      const vatRate = resolveLineVatRate(product || {}, companyVatRate);
      return {
        ...line,
        vat_rate_snap: vatRate,
        vat_amount: calculateVatAmount(taxableLineAmount, vatRate),
      };
    });
    const taxableAmount = Number((subtotal - (validated.discount_amount || 0)).toFixed(2));
    const taxAmount = Number(linesWithVat.reduce((sum, line) => sum + line.vat_amount, 0).toFixed(2));
    const totalAmount = Number((taxableAmount + (validated.freight_charge || 0) + taxAmount).toFixed(2));
    if (totalAmount <= 0) {
      return { success: false, message: "لا يمكن اعتماد فاتورة بقيمة صفر أو أقل. راجع الخصم وإجمالي الأصناف." };
    }
    const effectivePaidAmount = Math.min(totalAmount, Math.max(0, effectivePaidAmountBeforeCap));

    const totalDiscount = totalLineDiscounts + (validated.discount_amount || 0);
    const grossBeforeDiscount = subtotal + totalLineDiscounts;
    if (totalDiscount > 0 && grossBeforeDiscount > 0 && profile.role_code !== "ADMIN") {
      const discountPct = (totalDiscount / grossBeforeDiscount) * 100;
      if (discountPct > (profile.max_discount_pct || 0) && !hasPermission(profile, "sales_discount")) {
        return {
          success: false,
          message: `الخصم (${discountPct.toFixed(1)}%) يتجاوز الحد الأقصى المسموح لحسابك (${profile.max_discount_pct}%)`,
        };
      }
    }

    const remaining = Math.max(0, totalAmount - effectivePaidAmount);
    const { billingCustomerId, actualSubId } = await resolveCustomerHierarchyAndValidate(
      supabase,
      effectiveOrgId,
      validated.customer_id,
      validated.sub_customer_id,
      remaining,
      totalAmount,
      validated.invoice_date
    );

    const customerSnapshotIds = [billingCustomerId, actualSubId].filter(Boolean) as string[];
    let customerSnapshots: any[] = [];
    if (customerSnapshotIds.length > 0) {
      const { data, error } = await supabase
        .from("customers")
        .select("id, name_ar, phone, tax_id, address")
        .in("id", customerSnapshotIds);
      if (error || !data) {
        return { success: false, message: "فشل استرجاع بيانات العميل لحفظها في الفاتورة." };
      }
      customerSnapshots = data;
    }

    const customerSnapshotMap = new Map(customerSnapshots.map((customer) => [customer.id, customer]));
    const customerSnapshot = billingCustomerId ? customerSnapshotMap.get(billingCustomerId) : null;
    const subCustomerSnapshot = actualSubId ? customerSnapshotMap.get(actualSubId) : null;

    const staffMap = new Map((staffResult.data || []).map((s: any) => [s.id, s.full_name]));

    let contractorNameSnap: string | null = null;
    let contractorCommission = Number(validated.contractor_commission_amount ?? 0);
    const contractor = contractorResult.data;
    if (contractor) {
      contractorNameSnap = contractor.name_ar;
      if (validated.contractor_commission_amount == null) {
        contractorCommission = contractor.commission_type === "PERCENT"
          ? Number(((totalAmount * Number(contractor.commission_value || 0)) / 100).toFixed(2))
          : Number(Number(contractor.commission_value || 0).toFixed(2));
      }
    }

    const invoiceNumber = nextNumResult.data || `INV-${Date.now()}`;

    const { data: invoice, error: invErr } = await supabase
      .from("sales_invoices")
      .insert({
        organization_id: effectiveOrgId,
        branch_id: effectiveBranchId,
        warehouse_id: validated.warehouse_id,
        invoice_number: invoiceNumber,
        customer_id: billingCustomerId,
        sub_customer_id: actualSubId,
        customer_name_snap: customerSnapshot?.name_ar || null,
        customer_phone_snap: customerSnapshot?.phone || null,
        customer_tax_id_snap: customerSnapshot?.tax_id || null,
        customer_address_snap: customerSnapshot?.address || null,
        sub_customer_name_snap: subCustomerSnapshot?.name_ar || null,
        warehouse_name_snap: warehouseSnapshot.name_ar,
        organization_name_snap: organizationSnapshot.name_ar,
        organization_tax_number_snap: organizationSnapshot.tax_number,
        organization_commercial_reg_snap: organizationSnapshot.commercial_reg,
        organization_settings_snap: organizationSnapshot.settings,
        print_customer_mode: actualSubId ? "PARENT_AND_SUB" : validated.print_customer_mode,
        source_reservation_id: validated.source_reservation_id || null,
        payment_method_id: validated.payment_method_id || null,
        is_direct_dropship: validated.is_direct_dropship,
        invoice_date: validated.invoice_date,
        status: "DRAFT",
        payment_type: validated.payment_type,
        subtotal,
        discount_amount: validated.discount_amount || 0,
        tax_amount: taxAmount,
        vat_rate: companyVatRate,
        freight_charge: validated.freight_charge || 0,
        total_amount: totalAmount,
        paid_amount: effectivePaidAmount,
        delivered_by_id: validated.delivered_by_id || null,
        delivered_by_name_snap: validated.delivered_by_id ? (staffMap.get(validated.delivered_by_id) || null) : null,
        loaded_by_id: validated.loaded_by_id || null,
        loaded_by_name_snap: validated.loaded_by_id ? (staffMap.get(validated.loaded_by_id) || null) : null,
        carried_by_id: validated.carried_by_id || null,
        carried_by_name_snap: validated.carried_by_id ? (staffMap.get(validated.carried_by_id) || null) : null,
        contractor_id: validated.contractor_id || null,
        contractor_name_snap: contractorNameSnap,
        contractor_commission_amount: contractorCommission,
        notes: validated.notes || null,
        created_by: profile.id,
      })
      .select("id, invoice_number, qr_token")
      .single();

    if (invErr || !invoice) {
      return { success: false, message: toArabicActionError(invErr, "فشل إنشاء مسودة الفاتورة.") };
    }

    const linesToInsert = linesWithVat.map((l) => ({
      sales_invoice_id: invoice.id,
      ...l,
    }));

    const { error: linesErr } = await supabase.from("sales_invoice_lines").insert(linesToInsert);
    if (linesErr) {
      return { success: false, message: toArabicActionError(linesErr, "فشل إضافة بنود الفاتورة.") };
    }

    try {
      revalidatePath("/sales");
      revalidatePath("/quotes");
      revalidatePath("/delivery");
      revalidatePath("/contractors");
    } catch {
      // ignore revalidation errors in non-request contexts
    }
    return { success: true, invoiceId: invoice.id, invoiceNumber: invoice.invoice_number, qrToken: invoice.qr_token };
  } catch (err) {
    return { success: false, message: toArabicActionError(err, "تعذر إنشاء مسودة فاتورة البيع.") };
  }
}

/**
 * Approves a draft invoice atomically (COGS, stock deduction, reservation fulfillment, customer ledger).
 */
export async function approveSalesInvoice(invoiceId: string, idempotencyKey?: string): Promise<{ success: boolean; result?: unknown; error?: string }> {
  try {
    const { supabase, profile } = await getAuthenticatedProfile();
    if (!hasPermission(profile, "sales_approve")) {
      return { success: false, error: "ليس لديك صلاحية اعتماد الفواتير وصرف المخزون" };
    }

    const { data: invoice, error: invoiceError } = await supabase
      .from("sales_invoices")
      .select("id, organization_id, total_amount, status")
      .eq("id", invoiceId)
      .eq("organization_id", profile.organization_id)
      .maybeSingle();

    if (invoiceError || !invoice) {
      return { success: false, error: "تعذر تحميل الفاتورة للتحقق من قيمتها قبل الاعتماد." };
    }
    if (Number(invoice.total_amount) <= 0) {
      return { success: false, error: "لا يمكن اعتماد فاتورة بقيمة صفر أو أقل. راجع الخصم وإجمالي الأصناف." };
    }

    const { data, error } = await supabase.rpc("rpc_approve_sales_invoice_secure", {
      p_invoice_id: invoiceId,
      p_approved_by: profile.id,
      p_idempotency_key: idempotencyKey || `invoice:${invoiceId}`,
    });

    if (error) {
      return { success: false, error: approvalFailureMessage(error.message) };
    }

    revalidatePath("/sales");
    revalidatePath("/inventory");
    revalidatePath("/customers");
    revalidatePath("/finance");
    revalidatePath("/quotes");
    revalidatePath("/contractors");
    revalidatePath("/delivery");
    revalidatePath("/reports");
    revalidatePath("/");

    return { success: true, result: data };
  } catch (err) {
    return {
      success: false,
      error: approvalFailureMessage(err instanceof Error ? err.message : undefined),
    };
  }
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
  try {
  const validated = EditInvoiceSchema.parse(input);
  const { supabase, profile } = await getAuthenticatedProfile();

  if (profile.role_code !== "ADMIN") {
    return { success: false, error: "تعديل الفواتير متاح لحساب المدير العام فقط" };
  }

  const { data: invoice, error: invoiceError } = await supabase
    .from("sales_invoices")
    .select("id,organization_id")
    .eq("id", validated.invoice_id)
    .eq("organization_id", profile.organization_id)
    .single();
  if (invoiceError || !invoice) return { success: false, error: "الفاتورة غير موجودة في المؤسسة الحالية" };

  const productIds = [...new Set(validated.lines.map((line) => line.product_id))];
  const unitIds = [...new Set(validated.lines.map((line) => line.entered_unit_id))];
  const [{ data: products, error: productsError }, { data: unitRows }, { data: organizationTax, error: taxSettingsError }] = await Promise.all([
    supabase.from("products").select("id,vat_exempt,vat_rate_override").in("id", productIds),
    supabase.from("units").select("id,name_ar").in("id", unitIds),
    supabase.from("organizations").select("settings").eq("id", profile.organization_id).single(),
  ]);
  const unitNameMap = new Map((unitRows || []).map((unit) => [unit.id, unit.name_ar]));
  if (productsError || !products || products.length !== productIds.length) {
    return { success: false, error: "تعذر تحميل إعدادات الضريبة للأصناف المحددة" };
  }
  if (taxSettingsError || !organizationTax) {
    return { success: false, error: "تعذر تحميل معدل ضريبة الشركة" };
  }
  const productMap = new Map(products.map((product) => [product.id, product]));
  const subtotal = validated.lines.reduce(
    (sum, line) => sum + Number((line.entered_quantity * line.unit_price - (line.line_discount || 0)).toFixed(2)),
    0
  );
  const globalDiscount = Math.min(Math.max(0, validated.discount_amount), Math.max(0, subtotal));
  const companyVatRate = resolveEffectiveVatRate(organizationTax.settings, validated.invoice_date);
  const linesWithVat = validated.lines.map((line) => {
    const lineTotal = Number((line.entered_quantity * line.unit_price - (line.line_discount || 0)).toFixed(2));
    const discountShare = subtotal > 0 ? globalDiscount * Math.max(0, lineTotal) / subtotal : 0;
    const vatRate = resolveLineVatRate(productMap.get(line.product_id) || {}, companyVatRate);
    return {
      ...line,
      total_line_amount: lineTotal,
      vat_rate_snap: vatRate,
      vat_amount: calculateVatAmount(Math.max(0, lineTotal - discountShare), vatRate),
    };
  });
  const taxAmount = linesWithVat.reduce((sum, line) => sum + line.vat_amount, 0);
  const totalAmount = Number((subtotal - validated.discount_amount + validated.freight_charge + taxAmount).toFixed(2));
  const remaining = Math.max(
    0,
    totalAmount - validated.paid_amount
  );
  const { billingCustomerId, actualSubId } = await resolveCustomerHierarchyAndValidate(
    supabase,
    profile.organization_id,
    validated.customer_id,
    validated.sub_customer_id,
    remaining,
    totalAmount,
    validated.invoice_date,
    validated.invoice_id
  );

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
    p_lines: linesWithVat.map((line) => ({
      product_id: line.product_id,
      product_size_id: line.product_size_id || null,
      size_label_snap: line.size_label_snap || null,
      entered_quantity: line.entered_quantity,
      entered_unit_id: line.entered_unit_id,
      unit_name_snap: unitNameMap.get(line.entered_unit_id) || "",
      conversion_factor: line.conversion_factor,
      base_quantity: line.base_quantity || Number((line.entered_quantity * line.conversion_factor).toFixed(3)),
      unit_price_snap: line.unit_price,
      line_discount: line.line_discount,
      total_line_amount: line.total_line_amount,
      vat_rate_snap: line.vat_rate_snap,
      vat_amount: line.vat_amount,
      bars_count: line.bars_count ?? null,
      weight_kg: line.weight_kg ?? null,
      is_scrap: line.is_scrap,
      scrap_reason: line.scrap_reason || null,
      line_notes: line.line_notes || null,
      custom_price_override: line.custom_price_override,
    })),
  });
  if (error) return { success: false, error: `فشل تعديل الفاتورة: ${error.message}` };

  revalidatePath("/sales");
  revalidatePath(`/sales/${validated.invoice_id}`);
  revalidatePath("/inventory");
  revalidatePath("/customers");
  revalidatePath("/finance");
  revalidatePath("/reports");
  return { success: true, result: data };
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : "فشل تعديل الفاتورة",
    };
  }
}

/**
 * Req #5: Cancel an invoice cleanly with reason & audit trail.
 */
const CancelSalesInvoiceSchema = z.object({
  invoiceId: z.string().uuid("معرف الفاتورة غير صحيح."),
  reason: z.string().trim().min(3, "يجب كتابة سبب الإلغاء في ثلاثة أحرف على الأقل."),
  refundCash: z.boolean().optional(),
});

export async function cancelSalesInvoiceAction(params: {
  invoiceId: string;
  reason: string;
  refundCash?: boolean;
}): Promise<ActionResult<{ result: unknown }>> {
  const parsed = CancelSalesInvoiceSchema.safeParse(params ?? {});
  if (!parsed.success) {
    return {
      success: false,
      message: getValidationMessage(parsed.error.issues, "يرجى مراجعة بيانات إلغاء الفاتورة."),
    };
  }
  try {
    const validated = parsed.data;
    const { supabase, profile } = await getAuthenticatedProfile();
    if (!hasPermission(profile, "sales_cancel")) {
      return { success: false, message: "ليس لديك صلاحية إلغاء الفواتير." };
    }

    const { data, error } = await supabase.rpc("rpc_cancel_sales_invoice", {
      p_invoice_id: validated.invoiceId,
      p_cancelled_by: profile.id,
      p_reason: validated.reason,
      p_refund_cash: Boolean(validated.refundCash),
    });

    if (error || !data) {
      return { success: false, message: toArabicActionError(error, "الفاتورة غير موجودة أو تعذر إلغاؤها. تحقق من المعرّف والحالة ثم أعد المحاولة.") };
    }

    try {
      revalidatePath("/sales");
      revalidatePath("/inventory");
      revalidatePath("/customers");
      revalidatePath("/finance");
      revalidatePath("/activity");
      revalidatePath("/reports");
    } catch {
      // ignore revalidation errors in non-request contexts
    }
    return { success: true, result: data };
  } catch (err) {
    return { success: false, message: toArabicActionError(err, "تعذر إلغاء الفاتورة. يرجى المحاولة مرة أخرى.") };
  }
}

// ============================================================================
// RESERVATIONS (NON-DEDUCTING STOCK) & QR RECEIPTS (Req #3, #5, #8)
// ============================================================================
const CreateReservationSchema = z.object({
  organization_id: z.string().uuid().optional(),
  branch_id: z.string().uuid().optional(),
  warehouse_id: z.string().uuid("يجب تحديد المخزن للحجز"),
  customer_id: z.string().uuid("يجب تحديد العميل للحجز"),
  sub_customer_id: z.string().uuid().nullable().optional(),
  reservation_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "تاريخ الحجز غير صحيح"),
  expiry_date: z.string().nullable().optional(),
  discount_amount: z.number().min(0).default(0),
  freight_charge: z.number().min(0).default(0),
  paid_amount: z.number().min(0).default(0),
  notes: z.string().optional(),
  lines: z.array(SalesLineItemSchema).min(1, "يجب إضافة بند واحد على الأقل في الحجز"),
});

/**
 * Req #8: Creates a reservation that strictly does NOT deduct physical stock until converted to a sales invoice!
 */
export async function createReservationAction(input: z.input<typeof CreateReservationSchema>) {
  const parsed = CreateReservationSchema.safeParse(input);
  if (!parsed.success) {
    return {
      success: false as const,
      message: getValidationMessage(parsed.error.issues, "يرجى مراجعة بيانات الحجز."),
    };
  }
  try {
    const validated = parsed.data;
    const { supabase, profile } = await getAuthenticatedProfile();

    if (!hasPermission(profile, "sales_create")) {
      return { success: false as const, message: "ليس لديك صلاحية إنشاء حجوزات العملاء." };
    }

    const effectiveOrgId = validated.organization_id || profile.organization_id;
    if (effectiveOrgId !== profile.organization_id) {
      return { success: false as const, message: "لا يمكن إنشاء حجز لمؤسسة أخرى." };
    }
    let effectiveBranchId = validated.branch_id || profile.branch_id || "";
    if (!effectiveBranchId) {
      const { data: fallbackBranch } = await supabase
        .from("branches")
        .select("id")
        .eq("organization_id", effectiveOrgId)
        .eq("is_active", true)
        .order("name_ar")
        .limit(1)
        .maybeSingle();
      effectiveBranchId = fallbackBranch?.id || "";
    }
    if (!effectiveBranchId) {
      return { success: false as const, message: "لا يوجد فرع نشط مرتبط بالمؤسسة الحالية." };
    }

    const productIds = validated.lines.map((l) => l.product_id);
    const sizeIds = [...new Set(validated.lines.map((l) => l.product_size_id).filter(Boolean) as string[])];

    const [{ data: org }, { data: products }, { data: balances }, { data: activeRes }, { data: sizeRows }] = await Promise.all([
      supabase.from("organizations").select("allow_negative_stock").eq("id", effectiveOrgId).single(),
      supabase.from("products").select("id, name_ar").in("id", productIds),
      supabase.from("stock_balances").select("product_id, balance").eq("warehouse_id", validated.warehouse_id).in("product_id", productIds),
      supabase.from("reservations").select("reservation_lines(product_id, base_quantity, fulfilled_base_qty)").eq("warehouse_id", validated.warehouse_id).in("status", ["RESERVED", "PARTIAL_DELIVERY"]),
      sizeIds.length > 0 ? supabase.from("product_sizes").select("id, size_label").in("id", sizeIds) : Promise.resolve({ data: [] as any[] }),
    ]);

    const productMap = new Map((products || []).map((p) => [p.id, p.name_ar]));
    const sizeNameMap = new Map((sizeRows || []).map((s: any) => [s.id, s.size_label]));

    if (!org?.allow_negative_stock) {
      const physMap = new Map((balances || []).map((b: any) => [b.product_id, Number(b.balance || 0)]));
      const resMap = new Map<string, number>();
      (activeRes || []).forEach((r: any) => {
        (r.reservation_lines || []).forEach((rl: any) => {
          const rem = Math.max(0, Number(rl.base_quantity || 0) - Number(rl.fulfilled_base_qty || 0));
          resMap.set(rl.product_id, (resMap.get(rl.product_id) || 0) + rem);
        });
      });

      const requestedByProd = new Map<string, number>();
      validated.lines.forEach((line) => {
        const conv = line.conversion_factor || 1;
        const baseQty = line.base_quantity || Number((line.entered_quantity * conv).toFixed(3));
        requestedByProd.set(line.product_id, (requestedByProd.get(line.product_id) || 0) + baseQty);
      });
      for (const [prodId, reqQty] of requestedByProd.entries()) {
        const available = (physMap.get(prodId) || 0) - (resMap.get(prodId) || 0);
        if (reqQty > available + 0.0001) {
          const pName = productMap.get(prodId) || "الصنف";
          return {
            success: false as const,
            message: `الرصيد الحر المتاح للصنف "${pName}" (${available.toFixed(3)}) أقل من الكمية المطلوبة للحجز (${reqQty.toFixed(3)}).`,
          };
        }
      }
    }

    let subtotal = 0;
    const linesToInsert = validated.lines.map((line) => {
      const conv = line.conversion_factor || 1;
      const baseQty = line.base_quantity || Number((line.entered_quantity * conv).toFixed(3));
      const lineTotal = Number((line.entered_quantity * line.unit_price - (line.line_discount || 0)).toFixed(2));
      subtotal += lineTotal;
      const sizeLbl = line.size_label_snap || (line.product_size_id ? sizeNameMap.get(line.product_size_id) : null) || null;
      return {
        product_id: line.product_id,
        product_size_id: line.product_size_id || null,
        size_label_snap: sizeLbl,
        product_name_snap: (productMap.get(line.product_id) || "صنف") + (sizeLbl ? ` (${sizeLbl})` : "") + (line.is_scrap ? " [تالف]" : ""),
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
        line_notes: line.line_notes || null,
      };
    });

    const totalAmount = Math.max(0, Number((subtotal - validated.discount_amount + validated.freight_charge).toFixed(2)));
    const { billingCustomerId, actualSubId } = await resolveCustomerHierarchyAndValidate(
      supabase,
      effectiveOrgId,
      validated.customer_id,
      validated.sub_customer_id,
      0
    );

    const { data: nextNum } = await supabase.rpc("get_next_document_number", {
      p_org_id: effectiveOrgId,
      p_doc_type: "RES",
      p_prefix: "RES",
    });
    const resNumber = nextNum || `RES-${Date.now()}`;

    const { data: reservation, error: resErr } = await supabase
      .from("reservations")
      .insert({
        organization_id: effectiveOrgId,
        branch_id: effectiveBranchId,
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
        paid_amount: getReservationInsertPaidAmount(),
        notes: validated.notes || null,
        created_by: profile.id,
      })
      .select("id, reservation_number, qr_token")
      .single();

    if (resErr || !reservation) {
      return { success: false as const, message: toArabicActionError(resErr, "فشل تسجيل الحجز.") };
    }

    const { error: lineErr } = await supabase.from("reservation_lines").insert(
      linesToInsert.map((l) => ({ reservation_id: reservation.id, ...l }))
    );
    if (lineErr) {
      return { success: false as const, message: toArabicActionError(lineErr, "فشل حفظ أصناف الحجز.") };
    }

    await supabase.from("audit_logs").insert({
      organization_id: effectiveOrgId,
      user_id: profile.id,
      action: "CREATE_RESERVATION",
      entity_name: "reservations",
      entity_id: reservation.id,
      new_values: { reservation_number: reservation.reservation_number, total_amount: totalAmount, stock_deducted: false },
    });

    revalidatePath("/quotes");
    revalidatePath("/sales");
    revalidatePath("/inventory");
    return { success: true as const, reservation };
  } catch (err) {
    return { success: false as const, message: toArabicActionError(err, "تعذر تسجيل الحجز.") };
  }
}

const EditReservationSchema = z.object({
  reservation_id: z.string().uuid("معرف الحجز غير صحيح"),
  warehouse_id: z.string().uuid("يجب تحديد المخزن"),
  sub_customer_id: z.string().uuid().nullable().optional(),
  reservation_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "تاريخ الحجز غير صحيح"),
  expiry_date: z.string().nullable().optional(),
  discount_amount: z.number().min(0).default(0),
  freight_charge: z.number().min(0).default(0),
  notes: z.string().optional(),
  lines: z.array(SalesLineItemSchema).min(1, "يجب إضافة بند واحد على الأقل"),
});

export async function editReservationAction(input: z.input<typeof EditReservationSchema>): Promise<ActionResult> {
  const parsed = EditReservationSchema.safeParse(input);
  if (!parsed.success) {
    return {
      success: false,
      message: getValidationMessage(parsed.error.issues, "يرجى مراجعة بيانات تعديل الحجز."),
    };
  }
  try {
    const validated = parsed.data;
    const { supabase } = await getAuthenticatedProfile();
    const { error } = await supabase.rpc("rpc_edit_reservation", {
      p_reservation_id: validated.reservation_id,
      p_warehouse_id: validated.warehouse_id,
      p_sub_customer_id: validated.sub_customer_id || null,
      p_reservation_date: validated.reservation_date,
      p_expiry_date: validated.expiry_date || null,
      p_discount_amount: validated.discount_amount,
      p_freight_charge: validated.freight_charge,
      p_notes: validated.notes || null,
      p_lines: validated.lines.map((line) => ({
        product_id: line.product_id,
        product_size_id: line.product_size_id || null,
        size_label_snap: line.size_label_snap || null,
        entered_quantity: line.entered_quantity,
        entered_unit_id: line.entered_unit_id,
        conversion_factor: line.conversion_factor || 1,
        base_quantity: line.base_quantity || Number((line.entered_quantity * (line.conversion_factor || 1)).toFixed(3)),
        unit_price: line.unit_price,
        line_discount: line.line_discount || 0,
        bars_count: line.bars_count ?? null,
        weight_kg: line.weight_kg ?? null,
        is_scrap: line.is_scrap || false,
        scrap_reason: line.scrap_reason || null,
        line_notes: line.line_notes || null,
      })),
    });

    if (error) {
      return { success: false, message: toArabicActionError(error, "تعذر تعديل الحجز.") };
    }

    revalidatePath("/sales");
    revalidatePath("/quotes");
    revalidatePath("/inventory");
    revalidatePath(`/reservations/${validated.reservation_id}`);
    return { success: true };
  } catch (err) {
    return { success: false, message: toArabicActionError(err, "تعذر تعديل الحجز.") };
  }
}

export async function cancelReservationAction(params: {
  reservationId: string;
  reason: string;
  refundMode: "CREDIT_CUSTOMER" | "REFUND_CASH" | "NONE";
  cashboxId?: string | null;
}): Promise<ActionResult> {
  try {
    const schema = z.object({
      reservationId: z.string().uuid("معرف الحجز غير صحيح."),
      reason: z.string().trim().min(3, "سبب إلغاء الحجز مطلوب."),
      refundMode: z.enum(["CREDIT_CUSTOMER", "REFUND_CASH", "NONE"]),
      cashboxId: z.string().uuid().nullable().optional(),
    });
    const parsed = schema.safeParse(params ?? {});
    if (!parsed.success) {
      return {
        success: false,
        message: getValidationMessage(parsed.error.issues, "يرجى مراجعة بيانات إلغاء الحجز."),
      };
    }

    const { supabase, profile } = await getAuthenticatedProfile();
    if (parsed.data.refundMode === "REFUND_CASH" && parsed.data.cashboxId) {
      const { data: resRow } = await supabase
        .from("reservations")
        .select("paid_amount")
        .eq("id", parsed.data.reservationId)
        .eq("organization_id", profile.organization_id)
        .maybeSingle();
      const paidAmt = Number(resRow?.paid_amount || 0);
      if (paidAmt > 0) {
        const { data: box } = await supabase
          .from("cashboxes")
          .select("name_ar, current_balance")
          .eq("id", parsed.data.cashboxId)
          .eq("organization_id", profile.organization_id)
          .maybeSingle();
        if (!box || Number(box.current_balance || 0) < paidAmt) {
          return {
            success: false,
            message: box
              ? `رصيد "${box.name_ar}" المتاح (${Number(box.current_balance || 0).toFixed(2)} ج.م.) لا يكفي لرد عربون الحجز نقداً (${paidAmt.toFixed(2)} ج.م.).`
              : "الخزينة المحددة غير موجودة.",
          };
        }
      }
    }
    const { error } = await supabase.rpc("rpc_cancel_reservation", {
      p_reservation_id: parsed.data.reservationId,
      p_reason: parsed.data.reason,
      p_refund_mode: parsed.data.refundMode,
      p_cashbox_id: parsed.data.cashboxId || null,
    });

    if (error) {
      return { success: false, message: toArabicActionError(error, "تعذر إلغاء الحجز.") };
    }

    revalidatePath("/quotes");
    revalidatePath("/sales");
    revalidatePath("/inventory");
    revalidatePath("/finance");
    revalidatePath("/customers");
    revalidatePath(`/reservations/${parsed.data.reservationId}`);
    return { success: true };
  } catch (err) {
    return { success: false, message: toArabicActionError(err, "تعذر إلغاء الحجز.") };
  }
}
