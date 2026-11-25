"use server";

import { z } from "zod";
import { revalidatePath } from "next/cache";
import { getAuthenticatedProfile } from "@/lib/supabase/auth";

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
