"use server";

import { z } from "zod";
import { revalidatePath } from "next/cache";
import { getAuthenticatedProfile, hasPermission } from "@/lib/supabase/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { generateEntityCode } from "@/server/services/entity-codes";
import { RESTORE_TABLE_NAMES, stripGeneratedColumns } from "@/server/services/backup-restore";
import { normalizeCompanyName } from "@/lib/arabic";

const OrgSettingsSchema = z.object({
  name_ar: z.string().min(2),
  tax_number: z.string().nullable().optional(),
  commercial_reg: z.string().nullable().optional(),
  allow_negative_stock: z.boolean().default(false),
  settings: z.object({
    system_admin_name: z.string().trim().min(2).max(100).default("محمد مصطفى"),
    hotline: z.string().default(""),
    whatsapp: z.string().default(""),
    address: z.string().default(""),
    vat_rate: z.number({ invalid_type_error: "معدل الضريبة يجب أن يكون رقماً صحيحاً." }).min(0, "معدل الضريبة لا يمكن أن يكون سالباً.").max(100, "معدل الضريبة يجب ألا يتجاوز 100%.").default(14),
    vat_effective_from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).default("1900-01-01"),
    allow_direct_dropship: z.boolean().default(true),
    prevent_sell_below_cost: z.boolean().default(true),
    default_print_mode: z.enum(["A4", "A5", "THERMAL"]).default("A4"),
    whatsapp_api_mode: z.enum(["WA_LINK", "CLOUD_API"]).default("WA_LINK"),
    whatsapp_api_url: z.string().default(""),
    whatsapp_api_token: z.string().default(""),
    auto_backup_reminder_days: z.number().int().min(1).max(90).default(7),
    branding: z.object({
      site_name: z.string().min(2).max(150).default("شركة شديد لتجارة مواد البناء"),
      logo_data_url: z.string().max(1_500_000).default(""),
    }).default({}),
  }),
});

export type OrgSettingsInput = z.input<typeof OrgSettingsSchema>;

export async function recomputeStockBalancesAction() {
  const { supabase, profile } = await getAuthenticatedProfile();

  if (profile.role_code !== "ADMIN") {
    throw new Error("إعادة احتساب أرصدة المخزون متاحة لمسؤول النظام فقط");
  }

  const { data, error } = await supabase.rpc("rpc_reconcile_sales_return_movements");
  if (error) throw new Error(`فشل إعادة احتساب أرصدة المخزون: ${error.message}`);

  await supabase.from("audit_logs").insert({
    organization_id: profile.organization_id,
    user_id: profile.id,
    action: "RECOMPUTE_STOCK_BALANCES",
    entity_name: "stock_balances",
    entity_id: profile.organization_id,
    new_values: data,
  });

  revalidatePath("/settings");
  revalidatePath("/inventory");
  revalidatePath("/reports");
  revalidatePath("/sales/new");
  return data;
}

export async function updateOrganizationSettingsAction(input: OrgSettingsInput) {
  const parsed = OrgSettingsSchema.safeParse(input);
  if (!parsed.success) {
    const firstIssue = parsed.error.issues[0];
    return { success: false as const, message: firstIssue?.message || "يرجى مراجعة إعدادات الشركة المدخلة." };
  }
  const validated = parsed.data;
  try {
  const { supabase, profile } = await getAuthenticatedProfile();

  if (!hasPermission(profile, "admin_system_settings")) {
    return { success: false as const, message: "ليس لديك صلاحية تعديل إعدادات وسياسات المنظومة" };
  }

  const { data: currentOrganization, error: currentSettingsError } = await supabase
    .from("organizations")
    .select("settings")
    .eq("id", profile.organization_id)
    .single();
  if (currentSettingsError || !currentOrganization) {
    return { success: false as const, message: "تعذر تحميل إعدادات الشركة قبل حفظ معدل الضريبة" };
  }

  const currentSettings = (currentOrganization.settings || {}) as Record<string, any>;
  const savedRates = Array.isArray(currentSettings.vat_rates)
    ? currentSettings.vat_rates.filter((entry: any) =>
      entry && typeof entry.effective_from === "string" && Number.isFinite(Number(entry.rate))
    ).map((entry: any) => ({ rate: Number(entry.rate), effective_from: entry.effective_from }))
    : [];
  if (savedRates.length === 0) {
    const legacyRate = Number(currentSettings.vat_rate ?? 14);
    savedRates.push({
      rate: Number.isFinite(legacyRate) && legacyRate >= 0 && legacyRate <= 100 ? legacyRate : 14,
      effective_from: currentSettings.vat_effective_from || "1900-01-01",
    });
  }
  const vatRates = [
    ...savedRates.filter((entry: { effective_from: string }) => entry.effective_from !== validated.settings.vat_effective_from),
    { rate: validated.settings.vat_rate, effective_from: validated.settings.vat_effective_from },
  ].sort((left, right) => left.effective_from.localeCompare(right.effective_from));

  const normalizedName = normalizeCompanyName(validated.name_ar);
  const normalizedBranding = {
    ...validated.settings.branding,
    site_name: normalizeCompanyName(validated.settings.branding?.site_name || normalizedName),
  };

  const { error } = await supabase
    .from("organizations")
    .update({
      name_ar: normalizedName,
      tax_number: validated.tax_number || null,
      commercial_reg: validated.commercial_reg || null,
      allow_negative_stock: validated.allow_negative_stock,
      settings: { ...validated.settings, branding: normalizedBranding, vat_rates: vatRates },
      updated_at: new Date().toISOString(),
    })
    .eq("id", profile.organization_id);

  if (error) return { success: false as const, message: `فشل حفظ إعدادات المؤسسة: ${error.message}` };

  // Never store large base64 logo data URLs in audit_logs (they bloated /activity to 5.7 MB).
  const sanitizedLogo = normalizedBranding.logo_data_url
    ? `[logo:${normalizedBranding.logo_data_url.length}b]`
    : "";
  await supabase.from("audit_logs").insert({
    organization_id: profile.organization_id,
    user_id: profile.id,
    action: "UPDATE_ORG_SETTINGS",
    entity_name: "organizations",
    entity_id: profile.organization_id,
    new_values: {
      name_ar: normalizedName,
      tax_number: validated.tax_number || null,
      commercial_reg: validated.commercial_reg || null,
      allow_negative_stock: validated.allow_negative_stock,
      settings: {
        ...validated.settings,
        branding: { ...normalizedBranding, logo_data_url: sanitizedLogo },
      },
    },
  });

  revalidatePath("/settings");
  revalidatePath("/sales/new");
  revalidatePath("/finance");
  return { success: true as const };
  } catch (err) {
    return {
      success: false as const,
      message: err instanceof Error ? err.message : "تعذر حفظ إعدادات الشركة.",
    };
  }
}

const BranchSchema = z.object({
  id: z.string().uuid().optional(),
  code: z.string().trim().min(2).max(20).optional(),
  name_ar: z.string().trim().min(2).max(100),
  address: z.string().trim().max(300).nullable().optional(),
  phone: z.string().trim().max(25).nullable().optional(),
  is_active: z.boolean().default(true),
});

export type BranchInput = z.input<typeof BranchSchema>;

export async function saveBranchAction(input: BranchInput) {
  const validated = BranchSchema.parse(input);
  const { supabase, profile } = await getAuthenticatedProfile();

  if (!hasPermission(profile, "admin_system_settings")) {
    throw new Error("صلاحية إدارة النظام مطلوبة لإدارة الفروع");
  }

  const branchData = {
    code: validated.id ? validated.code : generateEntityCode("BR"),
    name_ar: validated.name_ar,
    address: validated.address || null,
    phone: validated.phone || null,
    is_active: validated.is_active,
    updated_at: new Date().toISOString(),
  };
  const query = validated.id
    ? supabase.from("branches").update(branchData).eq("id", validated.id).eq("organization_id", profile.organization_id)
    : supabase.from("branches").insert({ ...branchData, organization_id: profile.organization_id });
  const { error } = await query;

  if (error) throw new Error(`فشل حفظ الفرع: ${error.message}`);

  await supabase.from("audit_logs").insert({
    organization_id: profile.organization_id,
    user_id: profile.id,
    action: validated.id ? "UPDATE_BRANCH" : "CREATE_BRANCH",
    entity_name: "branches",
    entity_id: validated.id || null,
    new_values: validated,
  });

  revalidatePath("/settings");
  revalidatePath("/");
  return { success: true };
}

export async function switchCurrentBranchAction(branchId: string) {
  const validatedBranchId = z.string().uuid().parse(branchId);
  const { supabase, profile } = await getAuthenticatedProfile();
  const { data: branch, error: branchError } = await supabase
    .from("branches")
    .select("id")
    .eq("id", validatedBranchId)
    .eq("organization_id", profile.organization_id)
    .eq("is_active", true)
    .single();

  if (branchError || !branch) throw new Error("الفرع المحدد غير متاح داخل مؤسستك");

  const { error } = await supabase.from("profiles").update({ branch_id: validatedBranchId }).eq("id", profile.id);
  if (error) throw new Error(`فشل تغيير الفرع الحالي: ${error.message}`);

  await supabase.from("audit_logs").insert({
    organization_id: profile.organization_id,
    user_id: profile.id,
    action: "SWITCH_BRANCH",
    entity_name: "profiles",
    entity_id: profile.id,
    new_values: { branch_id: validatedBranchId },
  });

  revalidatePath("/", "layout");
  return { success: true };
}

const BackupOrganizationSchema = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);
const RestoreBatchSchema = z.object({
  organizationId: BackupOrganizationSchema,
  table: z.enum(RESTORE_TABLE_NAMES),
  rows: z.array(z.record(z.unknown())).min(1).max(200),
});

async function requireBackupRestoreAccess(organizationId: string) {
  const { supabase, profile } = await getAuthenticatedProfile();
  if (!hasPermission(profile, "admin_system_settings")) {
    throw new Error("صلاحية إدارة النظام مطلوبة لاستعادة نسخة احتياطية");
  }
  if (profile.organization_id !== organizationId) {
    throw new Error("لا يمكن استعادة نسخة تخص شركة أخرى");
  }
  return { supabase, profile };
}

export async function validateBackupRestoreAction(organizationId: string) {
  try {
    const backupOrganizationId = BackupOrganizationSchema.parse(organizationId);
    await requireBackupRestoreAccess(backupOrganizationId);
    return { success: true as const };
  } catch (error) {
    return { success: false as const, error: error instanceof Error ? error.message : "تعذر التحقق من صلاحية الاستعادة" };
  }
}

export async function restoreBackupRowsAction(input: unknown) {
  try {
    const validated = RestoreBatchSchema.parse(input);
    const { profile } = await requireBackupRestoreAccess(validated.organizationId);
    const admin = createAdminClient();
    const rows = validated.rows.map((row) => {
      if (typeof row.id !== "string" || !BackupOrganizationSchema.safeParse(row.id).success) {
        throw new Error(`يوجد سجل بمعرّف غير صالح في ${validated.table}`);
      }
      if (row.organization_id !== undefined && row.organization_id !== profile.organization_id) {
        throw new Error("تحتوي الدفعة على سجل لا يخص شركتك");
      }
      return stripGeneratedColumns(validated.table, row);
    });

    const { data, error } = await admin
      .from(validated.table)
      .upsert(rows, { onConflict: "id", ignoreDuplicates: true })
      .select("id");

    if (error) throw new Error(`تعذرت استعادة ${validated.table}: ${error.message}`);
    const inserted = data?.length || 0;
    return { success: true as const, table: validated.table, inserted, skipped: rows.length - inserted };
  } catch (error) {
    return { success: false as const, error: error instanceof Error ? error.message : "تعذرت استعادة دفعة البيانات" };
  }
}

export async function recordBackupRestoreAction(input: {
  organizationId: string;
  inserted: number;
  skipped: number;
}) {
  try {
    const summary = z.object({
      organizationId: BackupOrganizationSchema,
      inserted: z.number().int().nonnegative(),
      skipped: z.number().int().nonnegative(),
    }).parse(input);
    const { profile } = await requireBackupRestoreAccess(summary.organizationId);
    const admin = createAdminClient();
    const { error } = await admin.from("audit_logs").insert({
      organization_id: profile.organization_id,
      user_id: profile.id,
      action: "RESTORE_FULL_BACKUP",
      entity_name: "organizations",
      entity_id: profile.organization_id,
      new_values: {
        restored_at: new Date().toISOString(),
        inserted_rows: summary.inserted,
        skipped_existing_rows: summary.skipped,
      },
    });
    if (error) throw new Error(`تمت الاستعادة لكن تعذر تسجيلها في سجل النشاط: ${error.message}`);
    revalidatePath("/", "layout");
    revalidatePath("/sales");
    revalidatePath("/inventory");
    revalidatePath("/finance");
    revalidatePath("/customers");
    revalidatePath("/suppliers");
    return { success: true as const };
  } catch (error) {
    return { success: false as const, error: error instanceof Error ? error.message : "تعذر تسجيل نتيجة الاستعادة" };
  }
}

/**
 * Exports a complete JSON snapshot of the organization's live Supabase data
 * so the owner can save offline copies anytime.
 */
export async function exportFullBackupAction() {
  const { supabase, profile } = await getAuthenticatedProfile();

  if (!hasPermission(profile, "admin_system_settings")) {
    return {
      success: false as const,
      error: "صلاحية إدارة النظام مطلوبة لتصدير نسخة احتياطية كاملة",
    };
  }

  const orgId = profile.organization_id;
  const [
    org,
    branches,
    warehouses,
    units,
    categories,
    brands,
    products,
    customers,
    suppliers,
    goodsReceipts,
    inventoryCostLayers,
    invoices,
    salesReturns,
    purchaseOrders,
    reservations,
    receipts,
    payments,
    expenses,
    cashboxes,
    stockMovements,
    cashMovements,
    paymentMethods,
    supplierTransactions,
    deliveryOrders,
    vehicles,
    drivers,
    auditLogs,
    documentSequences,
    importJobs,
    quotations,
    inventorySnapshots,
  ] = await Promise.all([
    supabase.from("organizations").select("*").eq("id", orgId).single(),
    supabase.from("branches").select("*").eq("organization_id", orgId),
    supabase.from("warehouses").select("*").eq("organization_id", orgId),
    supabase.from("units").select("*"),
    supabase.from("product_categories").select("*").eq("organization_id", orgId),
    supabase.from("brands").select("*").eq("organization_id", orgId),
    supabase.from("products").select("*, product_unit_conversions(*), product_price_history(*)").eq("organization_id", orgId),
    supabase.from("customers").select("*").eq("organization_id", orgId),
    supabase.from("suppliers").select("*").eq("organization_id", orgId),
    supabase.from("goods_receipts").select("*, goods_receipt_lines(*), goods_receipt_expenses(*)").eq("organization_id", orgId),
    supabase.from("inventory_cost_layers").select("*").eq("organization_id", orgId),
    supabase.from("sales_invoices").select("*, sales_invoice_lines(*, cost_allocations(*))").eq("organization_id", orgId),
    supabase.from("sales_returns").select("*, sales_return_lines(*)").eq("organization_id", orgId),
    supabase.from("purchase_orders").select("*, purchase_order_lines(*)").eq("organization_id", orgId),
    supabase.from("reservations").select("*, reservation_lines(*)").eq("organization_id", orgId),
    supabase.from("receipts").select("*, receipt_allocations(*), receipt_payment_splits(*)").eq("organization_id", orgId),
    supabase.from("payments").select("*").eq("organization_id", orgId),
    supabase.from("expenses").select("*").eq("organization_id", orgId),
    supabase.from("cashboxes").select("*").eq("organization_id", orgId),
    supabase.from("stock_movements").select("*").eq("organization_id", orgId),
    supabase.from("cash_movements").select("*").eq("organization_id", orgId),
    supabase.from("payment_methods").select("*").eq("organization_id", orgId),
    supabase.from("supplier_transactions").select("*, supplier_transaction_lines(*)").eq("organization_id", orgId),
    supabase.from("delivery_orders").select("*, delivery_order_lines(*)").eq("organization_id", orgId),
    supabase.from("vehicles").select("*").eq("organization_id", orgId),
    supabase.from("drivers").select("*").eq("organization_id", orgId),
    supabase.from("audit_logs").select("*").eq("organization_id", orgId),
    supabase.from("document_sequences").select("*").eq("organization_id", orgId),
    supabase.from("import_jobs").select("*").eq("organization_id", orgId),
    supabase.from("quotations").select("*").eq("organization_id", orgId),
    supabase.from("inventory_snapshots").select("*").eq("organization_id", orgId),
  ]);

  const queryResults = [
    org, branches, warehouses, units, categories, brands, products, customers, suppliers,
    goodsReceipts, inventoryCostLayers, invoices, salesReturns, purchaseOrders, reservations,
    receipts, payments, expenses, cashboxes, stockMovements, cashMovements,
    paymentMethods, supplierTransactions, deliveryOrders, vehicles, drivers, auditLogs,
    documentSequences, importJobs, quotations, inventorySnapshots,
  ];
  const failedQuery = queryResults.find((result) => result.error);
  if (failedQuery?.error) {
    throw new Error(`فشل تصدير الأرشيف: ${failedQuery.error.message}`);
  }

  await supabase.from("audit_logs").insert({
    organization_id: orgId,
    user_id: profile.id,
    action: "EXPORT_FULL_BACKUP",
    entity_name: "organizations",
    entity_id: orgId,
    new_values: { exported_at: new Date().toISOString() },
  });

  return {
    success: true as const,
    backup: {
      exportedAt: new Date().toISOString(),
      organization: org.data,
      data: {
      branches: branches.data || [],
      warehouses: warehouses.data || [],
      units: units.data || [],
      product_categories: categories.data || [],
      brands: brands.data || [],
      products: products.data || [],
      customers: customers.data || [],
      suppliers: suppliers.data || [],
      goods_receipts: goodsReceipts.data || [],
      inventory_cost_layers: inventoryCostLayers.data || [],
      sales_invoices: invoices.data || [],
      sales_returns: salesReturns.data || [],
      purchase_orders: purchaseOrders.data || [],
      reservations: reservations.data || [],
      receipts: receipts.data || [],
      payments: payments.data || [],
      expenses: expenses.data || [],
      cashboxes: cashboxes.data || [],
      stock_movements: stockMovements.data || [],
      cash_movements: cashMovements.data || [],
      payment_methods: paymentMethods.data || [],
      supplier_transactions: supplierTransactions.data || [],
      delivery_orders: deliveryOrders.data || [],
      vehicles: vehicles.data || [],
      drivers: drivers.data || [],
      audit_logs: auditLogs.data || [],
      document_sequences: documentSequences.data || [],
      import_jobs: importJobs.data || [],
      quotations: quotations.data || [],
      inventory_snapshots: inventorySnapshots.data || [],
      },
    },
  };
}
