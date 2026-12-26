"use server";

import { z } from "zod";
import { revalidatePath } from "next/cache";
import { getAuthenticatedProfile, hasPermission } from "@/lib/supabase/auth";
import { createSalesInvoiceDraft } from "@/server/actions/sales";

const SnapshotSchema = z.object({
  snapshot_title: z.string().min(2),
  period_type: z.enum(["DAILY", "WEEKLY", "MONTHLY", "YEARLY", "CUSTOM"]),
  period_start: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  period_end: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  summary_json: z.record(z.any()),
  lines_json: z.array(z.any()),
});

export async function saveInventorySnapshotAction(input: z.input<typeof SnapshotSchema>) {
  const validated = SnapshotSchema.parse(input);
  const { supabase, profile } = await getAuthenticatedProfile();

  if (!hasPermission(profile, "reports_export_excel")) {
    throw new Error("ليس لديك صلاحية حفظ أو تصدير لقطات الجرد");
  }

  const { data, error } = await supabase
    .from("inventory_snapshots")
    .insert({
      organization_id: profile.organization_id,
      snapshot_title: validated.snapshot_title,
      period_type: validated.period_type,
      period_start: validated.period_start,
      period_end: validated.period_end,
      summary_json: validated.summary_json,
      lines_json: validated.lines_json,
      created_by: profile.id,
    })
    .select("*")
    .single();

  if (error) throw new Error(`فشل حفظ لقطة الجرد: ${error.message}`);

  revalidatePath("/reports");
  revalidatePath("/archive");
  return { success: true, snapshot: data };
}

const QuotationSchema = z.object({
  customer_id: z.string().uuid().nullable().optional(),
  customer_name_snap: z.string().min(2),
  quote_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  expiry_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  items_summary: z.string().min(2),
  total_amount: z.number().min(0),
  lines_json: z.array(z.any()).default([]),
  notes: z.string().optional(),
});

export async function createQuotationAction(input: z.input<typeof QuotationSchema>) {
  const validated = QuotationSchema.parse(input);
  const { supabase, profile } = await getAuthenticatedProfile();

  if (!hasPermission(profile, "sales_create")) {
    throw new Error("ليس لديك صلاحية إنشاء عروض الأسعار");
  }

  const { data: nextNum } = await supabase.rpc("get_next_document_number", {
    p_org_id: profile.organization_id,
    p_doc_type: "QUO",
    p_prefix: "QUO",
  });

  const quoteNumber = nextNum || `QUO-${Date.now()}`;
  const { data, error } = await supabase
    .from("quotations")
    .insert({
      organization_id: profile.organization_id,
      quote_number: quoteNumber,
      customer_id: validated.customer_id || null,
      customer_name_snap: validated.customer_name_snap,
      quote_date: validated.quote_date,
      expiry_date: validated.expiry_date,
      status: "ACTIVE",
      total_amount: validated.total_amount,
      items_summary: validated.items_summary,
      lines_json: validated.lines_json,
      notes: validated.notes || null,
      created_by: profile.id,
    })
    .select("*")
    .single();

  if (error) throw new Error(`فشل حفظ عرض السعر: ${error.message}`);
  revalidatePath("/quotes");
  return { success: true, quotation: data };
}

export async function convertQuotationToInvoiceAction(quotationId: string, warehouseId: string) {
  const { supabase, profile } = await getAuthenticatedProfile();

  if (!hasPermission(profile, "sales_create")) {
    throw new Error("ليس لديك صلاحية تحويل عرض السعر إلى فاتورة");
  }

  const parsedWarehouseId = z.string().uuid("يرجى اختيار المخزن أولاً قبل تحويل عرض السعر إلى فاتورة.").safeParse(warehouseId);
  if (!parsedWarehouseId.success) {
    throw new Error("يرجى اختيار المخزن أولاً قبل تحويل عرض السعر إلى فاتورة.");
  }

  const { data: quotation, error: quotationError } = await supabase
    .from("quotations")
    .select("id, customer_id, quote_number, quote_date, lines_json, total_amount, status")
    .eq("id", quotationId)
    .eq("organization_id", profile.organization_id)
    .single();

  if (quotationError || !quotation) {
    throw new Error("تعذر العثور على عرض السعر المطلوب.");
  }
  if (quotation.status !== "ACTIVE") {
    throw new Error("لا يمكن تحويل عرض سعر غير نشط.");
  }

  const { data: warehouse } = await supabase
    .from("warehouses")
    .select("id, branch_id")
    .eq("id", parsedWarehouseId.data)
    .eq("organization_id", profile.organization_id)
    .eq("is_active", true)
    .maybeSingle();

  if (!warehouse) throw new Error("المخزن المختار غير نشط أو غير موجود في المؤسسة الحالية.");

  let resolvedBranchId = warehouse.branch_id || profile.branch_id || undefined;
  if (!resolvedBranchId) {
    const { data: branch } = await supabase
      .from("branches")
      .select("id")
      .eq("organization_id", profile.organization_id)
      .eq("is_active", true)
      .order("name_ar")
      .limit(1)
      .maybeSingle();
    resolvedBranchId = branch?.id || undefined;
  }

  const rawLines = Array.isArray(quotation.lines_json) ? quotation.lines_json : [];

  const lines = rawLines.map((line: any) => ({
    product_id: line.product_id,
    entered_quantity: Number(line.entered_quantity || line.quantity),
    entered_unit_id: line.entered_unit_id || line.base_unit_id,
    conversion_factor: Number(line.conversion_factor || 1),
    base_quantity: Number(line.base_quantity || line.entered_quantity || line.quantity),
    unit_price: Number(line.unit_price || 0),
    line_discount: Number(line.line_discount || 0),
    bars_count: line.bars_count ?? null,
    weight_kg: line.weight_kg ?? null,
    is_scrap: Boolean(line.is_scrap),
    scrap_reason: line.scrap_reason ?? null,
  }));

  if (lines.length === 0) throw new Error("عرض السعر لا يحتوي على بنود قابلة للتحويل.");

  const invoice = await createSalesInvoiceDraft({
    branch_id: resolvedBranchId,
    warehouse_id: warehouse.id,
    customer_id: quotation.customer_id || null,
    invoice_date: new Date().toISOString().slice(0, 10),
    payment_type: "CREDIT",
    discount_amount: 0,
    paid_amount: 0,
    freight_charge: 0,
    notes: `تحويل مباشر من عرض السعر ${quotation.quote_number || quotationId}`,
    lines,
  });

  if (!invoice.success) {
    throw new Error(invoice.message);
  }
  if (!invoice.invoiceId) {
    throw new Error("تم تجهيز التحويل لكن تعذر إنشاء مسودة فاتورة المبيعات.");
  }

  const { error: updateError } = await supabase
    .from("quotations")
    .update({
      status: "CONVERTED_INVOICE",
      converted_doc_number: invoice.invoiceNumber,
    })
    .eq("id", quotation.id)
    .eq("organization_id", profile.organization_id);

  if (updateError) throw new Error(`تم إنشاء الفاتورة لكن تعذر تحديث عرض السعر: ${updateError.message}`);

  revalidatePath("/quotes");
  revalidatePath("/sales");
  revalidatePath("/sales/new");
  return { success: true, invoiceId: invoice.invoiceId, invoiceNumber: invoice.invoiceNumber };
}
