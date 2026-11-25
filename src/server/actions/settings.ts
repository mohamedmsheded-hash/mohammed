"use server";

import { z } from "zod";
import { revalidatePath } from "next/cache";
import { getAuthenticatedProfile, hasPermission } from "@/lib/supabase/auth";

const OrgSettingsSchema = z.object({
  name_ar: z.string().min(2),
  tax_number: z.string().nullable().optional(),
  commercial_reg: z.string().nullable().optional(),
  allow_negative_stock: z.boolean().default(false),
  settings: z.object({
    hotline: z.string().default(""),
    whatsapp: z.string().default(""),
    address: z.string().default(""),
    shift_mode: z.enum(["FLEXIBLE", "REQUIRED"]).default("FLEXIBLE"),
    allow_direct_dropship: z.boolean().default(true),
    prevent_sell_below_cost: z.boolean().default(true),
    default_print_mode: z.enum(["A4", "A5", "THERMAL"]).default("A4"),
    whatsapp_api_mode: z.enum(["WA_LINK", "CLOUD_API"]).default("WA_LINK"),
    whatsapp_api_url: z.string().default(""),
    whatsapp_api_token: z.string().default(""),
    auto_backup_reminder_days: z.number().int().min(1).max(90).default(7),
  }),
});

export type OrgSettingsInput = z.input<typeof OrgSettingsSchema>;

export async function updateOrganizationSettingsAction(input: OrgSettingsInput) {
  const validated = OrgSettingsSchema.parse(input);
  const { supabase, profile } = await getAuthenticatedProfile();

  if (!hasPermission(profile, "admin_system_settings")) {
    throw new Error("ليس لديك صلاحية تعديل إعدادات وسياسات المنظومة");
  }

  const { error } = await supabase
    .from("organizations")
    .update({
      name_ar: validated.name_ar,
      tax_number: validated.tax_number || null,
      commercial_reg: validated.commercial_reg || null,
      allow_negative_stock: validated.allow_negative_stock,
      settings: validated.settings,
      updated_at: new Date().toISOString(),
    })
    .eq("id", profile.organization_id);

  if (error) throw new Error(`فشل حفظ إعدادات المؤسسة: ${error.message}`);

  await supabase.from("audit_logs").insert({
    organization_id: profile.organization_id,
    user_id: profile.id,
    action: "UPDATE_ORG_SETTINGS",
    entity_name: "organizations",
    entity_id: profile.organization_id,
    new_values: validated,
  });

  revalidatePath("/settings");
  revalidatePath("/sales/new");
  revalidatePath("/finance");
  return { success: true };
}

/**
 * Exports a complete JSON snapshot of the organization's live Supabase data
 * so the owner can save offline copies anytime.
 */
export async function exportFullBackupAction() {
  const { supabase, profile } = await getAuthenticatedProfile();

  if (!hasPermission(profile, "admin_system_settings")) {
    throw new Error("صلاحية إدارة النظام مطلوبة لتصدير نسخة احتياطية كاملة");
  }

  const orgId = profile.organization_id;
  const [
    org,
    warehouses,
    products,
    customers,
    suppliers,
    invoices,
    reservations,
    receipts,
    payments,
    expenses,
    stockMovements,
    cashMovements,
    paymentMethods,
  ] = await Promise.all([
    supabase.from("organizations").select("*").eq("id", orgId).single(),
    supabase.from("warehouses").select("*").eq("organization_id", orgId),
    supabase.from("products").select("*").eq("organization_id", orgId),
    supabase.from("customers").select("*").eq("organization_id", orgId),
    supabase.from("suppliers").select("*").eq("organization_id", orgId),
    supabase.from("sales_invoices").select("*, sales_invoice_lines(*)").eq("organization_id", orgId),
    supabase.from("reservations").select("*, reservation_lines(*)").eq("organization_id", orgId),
    supabase.from("receipts").select("*").eq("organization_id", orgId),
    supabase.from("payments").select("*").eq("organization_id", orgId),
    supabase.from("expenses").select("*").eq("organization_id", orgId),
    supabase.from("stock_movements").select("*").eq("organization_id", orgId),
    supabase.from("cash_movements").select("*").eq("organization_id", orgId),
    supabase.from("payment_methods").select("*").eq("organization_id", orgId),
  ]);

  await supabase.from("audit_logs").insert({
    organization_id: orgId,
    user_id: profile.id,
    action: "EXPORT_FULL_BACKUP",
    entity_name: "organizations",
    entity_id: orgId,
    new_values: { exported_at: new Date().toISOString() },
  });

  return {
    exportedAt: new Date().toISOString(),
    organization: org.data,
    data: {
      warehouses: warehouses.data || [],
      products: products.data || [],
      customers: customers.data || [],
      suppliers: suppliers.data || [],
      sales_invoices: invoices.data || [],
      reservations: reservations.data || [],
      receipts: receipts.data || [],
      payments: payments.data || [],
      expenses: expenses.data || [],
      stock_movements: stockMovements.data || [],
      cash_movements: cashMovements.data || [],
      payment_methods: paymentMethods.data || [],
    },
  };
}
