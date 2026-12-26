"use server";

import { z } from "zod";
import { revalidatePath } from "next/cache";
import { getAuthenticatedProfile, hasPermission } from "@/lib/supabase/auth";
import { getValidationMessage, toArabicActionError, type ActionResult } from "@/lib/action-result";
import { normalizeWarehouseNameKey } from "@/lib/arabic";
import { validateEntityNameGuard } from "@/lib/product-guards";
import { EgyptianPhoneSchema } from "@/lib/validation";
import { generateEntityCode } from "@/server/services/entity-codes";

const PhoneSchema = EgyptianPhoneSchema;

const NationalIdSchema = z
  .string()
  .trim()
  .regex(/^\d{14}$/, "الرقم القومي يجب أن يتكون من 14 رقماً صحيحاً.")
  .nullable()
  .optional()
  .or(z.literal("").transform(() => null));

const WarehouseSchema = z.object({
  id: z.string().uuid().optional(),
  code: z.string().trim().min(2).max(20).optional(),
  name_ar: z.string().trim().min(2, "اسم المخزن مطلوب (حرفان على الأقل).").max(100, "اسم المخزن يجب ألا يتجاوز 100 حرف."),
  address: z.string().trim().max(500).nullable().optional(),
  is_scrap_yard: z.boolean().default(false),
});

export type WarehouseInput = z.input<typeof WarehouseSchema>;

export async function saveWarehouseAction(input: WarehouseInput): Promise<ActionResult> {
  const parsed = WarehouseSchema.safeParse(input);
  if (!parsed.success) {
    return {
      success: false,
      message: getValidationMessage(parsed.error.issues, "يرجى إدخال اسم مخزن صحيح."),
    };
  }
  try {
    const validated = parsed.data;
    const guardError = validateEntityNameGuard(validated.name_ar, "مخزن");
    if (guardError) return { success: false, message: guardError };
    const { supabase, profile } = await getAuthenticatedProfile();

    if (!hasPermission(profile, "admin_system_settings")) {
      return { success: false, message: "ليس لديك صلاحية إدارة المخازن." };
    }

    const { data: existingWarehouses } = await supabase
      .from("warehouses")
      .select("id, name_ar")
      .eq("organization_id", profile.organization_id);

    const normalizedNameKey = normalizeWarehouseNameKey(validated.name_ar);
    const duplicate = (existingWarehouses || []).find((w: any) => {
      if (w.id === validated.id) return false;
      const existingRaw = String(w.name_ar || "").trim().toLocaleLowerCase();
      if (existingRaw === validated.name_ar.trim().toLocaleLowerCase()) return true;
      return Boolean(normalizedNameKey) && normalizeWarehouseNameKey(w.name_ar) === normalizedNameKey;
    });
    if (duplicate) {
      return {
        success: false,
        message: `يوجد مخزن آخر مسجل بنفس الاسم أو بنفس الكلمات بترتيب مختلف «${duplicate.name_ar}»؛ اختر اسماً مميزاً.`,
      };
    }

    const row = {
      organization_id: profile.organization_id,
      code: validated.id ? validated.code?.toUpperCase() : generateEntityCode("WH"),
      name_ar: validated.name_ar.trim(),
      address: validated.address || null,
      is_scrap_yard: validated.is_scrap_yard,
      branch_id: profile.branch_id || null,
      updated_at: new Date().toISOString(),
    };

    const query = validated.id
      ? supabase.from("warehouses").update(row).eq("id", validated.id).eq("organization_id", profile.organization_id)
      : supabase.from("warehouses").insert(row);
    const { error } = await query;
    if (error) {
      return { success: false, message: toArabicActionError(error, "تعذر حفظ بيانات المخزن.") };
    }

    revalidatePath("/inventory");
    revalidatePath("/products");
    revalidatePath("/sales");
    revalidatePath("/purchases");
    return {
      success: true,
      message: validated.id ? `تم تحديث بيانات المخزن «${row.name_ar}» بنجاح.` : `تم إضافة المخزن «${row.name_ar}» بنجاح.`,
    };
  } catch (err) {
    return { success: false, message: toArabicActionError(err, "تعذر حفظ بيانات المخزن.") };
  }
}

export async function setWarehouseActiveAction(warehouseId: string, isActive: boolean): Promise<ActionResult> {
  const parsedId = z.string().uuid("معرف المخزن غير صحيح.").safeParse(warehouseId);
  if (!parsedId.success) {
    return { success: false, message: "معرف المخزن غير صحيح." };
  }
  try {
    const { supabase, profile } = await getAuthenticatedProfile();

    if (!hasPermission(profile, "admin_system_settings")) {
      return { success: false, message: "ليس لديك صلاحية إدارة المخازن." };
    }

    const { error } = await supabase
      .from("warehouses")
      .update({ is_active: isActive, updated_at: new Date().toISOString() })
      .eq("id", parsedId.data)
      .eq("organization_id", profile.organization_id);
    if (error) {
      return { success: false, message: toArabicActionError(error, "تعذر تحديث حالة المخزن.") };
    }

    revalidatePath("/inventory");
    revalidatePath("/products");
    revalidatePath("/sales");
    revalidatePath("/purchases");
    return {
      success: true,
      message: isActive ? "تمت إعادة تفعيل المخزن بنجاح." : "تمت أرشفة المخزن مع حفظ كافة سجلاته.",
    };
  } catch (err) {
    return { success: false, message: toArabicActionError(err, "تعذر تحديث حالة المخزن.") };
  }
}

const CustomerSchema = z.object({
  id: z.string().uuid().optional(),
  code: z.string().trim().min(2).optional(),
  name_ar: z.string().trim().min(2, "اسم العميل مطلوب ولا يمكن تركه فارغًا"),
  phone: PhoneSchema,
  national_id: NationalIdSchema,
  address: z.string().trim().nullable().optional(),
  tax_id: z.string().trim().nullable().optional(),
  commercial_reg: z.string().trim().nullable().optional(),
  credit_limit: z.number().min(0, "حد الائتمان لا يمكن أن يكون سالباً.").default(0),
  payment_terms_days: z.number().int().min(0, "فترة السماح لا يمكن أن تكون سالبة.").default(0),
  is_active: z.boolean().default(true),
  parent_customer_id: z.string().uuid().nullable().optional(),
  sub_credit_limit: z.number().min(0, "سقف العميل الفرعي لا يمكن أن يكون سالباً.").default(0),
  sub_period_type: z.enum(["DAILY", "MONTHLY", "UNLIMITED"]).default("MONTHLY"),
  invoice_print_preference: z.enum(["PARENT_ONLY", "PARENT_AND_SUB"]).default("PARENT_AND_SUB"),
  customer_tier: z.enum(["RETAIL", "WHOLESALE", "SUPER_WHOLESALE", "VIP"]).default("RETAIL"),
});

export type CustomerInput = z.input<typeof CustomerSchema>;

export async function saveCustomerAction(input: CustomerInput) {
  try {
    const validated = CustomerSchema.parse(input);
    const guardError = validateEntityNameGuard(validated.name_ar, "عميل");
    if (guardError) return { success: false as const, error: guardError };
    const { supabase, profile } = await getAuthenticatedProfile();

    if (!hasPermission(profile, "sales_create")) {
      return { success: false as const, error: "ليس لديك صلاحية إضافة العملاء أو تعديل بياناتهم" };
    }

    if (validated.id && validated.parent_customer_id && validated.id === validated.parent_customer_id) {
      return { success: false as const, error: "لا يمكن ربط العميل بنفسه كحساب رئيسي" };
    }

    const row = {
      organization_id: profile.organization_id,
      code: validated.id ? validated.code?.toUpperCase() : generateEntityCode("CUS"),
      name_ar: validated.name_ar,
      phone: validated.phone,
      national_id: validated.national_id || null,
      address: validated.address || null,
      tax_id: validated.tax_id || null,
      commercial_reg: validated.commercial_reg || null,
      credit_limit: validated.credit_limit,
      payment_terms_days: validated.payment_terms_days,
      is_active: validated.is_active,
      parent_customer_id: validated.parent_customer_id || null,
      sub_credit_limit: validated.sub_credit_limit,
      sub_period_type: validated.sub_period_type,
      invoice_print_preference: validated.invoice_print_preference,
      customer_tier: validated.customer_tier,
    };

    const query = validated.id
      ? supabase.from("customers").update(row).eq("id", validated.id).eq("organization_id", profile.organization_id).select("*").single()
      : supabase.from("customers").insert(row).select("*").single();
    const { data, error } = await query;
    if (error?.code === "23505") {
      return { success: false as const, error: "تعذر حفظ العميل لأن هذا الكود مستخدم بالفعل" };
    }
    if (error?.code === "23514") {
      return { success: false as const, error: "اسم العميل مطلوب ولا يمكن حفظه فارغًا" };
    }
    if (error) {
      return { success: false as const, error: "تعذر حفظ العميل. راجع الاسم والهاتف والصلاحية ثم أعد المحاولة." };
    }

    revalidatePath("/customers");
    revalidatePath("/sales/new");
    await supabase.from("audit_logs").insert({
      organization_id: profile.organization_id,
      user_id: profile.id,
      action: validated.id ? "UPDATE_CUSTOMER" : "CREATE_CUSTOMER",
      entity_name: "customers",
      entity_id: data.id,
      new_values: { name_ar: data.name_ar, code: data.code, phone: data.phone, credit_limit: data.credit_limit },
    });
    return { success: true as const, customer: data };
  } catch (error) {
    const message = error instanceof z.ZodError
      ? error.issues[0]?.message || "بيانات العميل غير صالحة"
      : error instanceof Error
        ? error.message
        : "تعذر حفظ العميل. حاول مرة أخرى.";
    return { success: false as const, error: message };
  }
}

export async function deactivateCustomerAction(customerId: string) {
  const { supabase, profile } = await getAuthenticatedProfile();
  if (!hasPermission(profile, "admin_system_settings")) {
    throw new Error("إيقاف العملاء متاح للمسؤول المخوّل فقط");
  }

  const { data, error } = await supabase
    .from("customers")
    .update({ is_active: false, updated_at: new Date().toISOString() })
    .eq("id", customerId)
    .eq("organization_id", profile.organization_id)
    .select("id")
    .maybeSingle();
  if (error) throw new Error(`فشل إيقاف العميل: ${error.message}`);
  if (!data) throw new Error("لم يتم إيقاف العميل؛ قد لا يتبع المؤسسة الحالية أو لم تعد حالته نشطة");
  revalidatePath("/customers");
  return { success: true };
}

export async function deleteCustomerAction(customerId: string) {
  try {
    const id = z.string().uuid("معرف العميل غير صحيح").parse(customerId);
    const { supabase, profile } = await getAuthenticatedProfile();
    if (!hasPermission(profile, "admin_system_settings")) {
      return { success: false as const, error: "حذف العملاء متاح للمسؤول المخوّل فقط" };
    }

    const { data, error } = await supabase
      .from("customers")
      .delete()
      .eq("id", id)
      .eq("organization_id", profile.organization_id)
      .select("id")
      .maybeSingle();

    if (error?.code === "23503") {
      return {
        success: false as const,
        error: "لا يمكن حذف العميل لارتباطه بفواتير أو إيصالات أو حجوزات سابقة؛ يمكنك إيقافه بدل الحذف.",
      };
    }
    if (error) {
      return { success: false as const, error: "تعذر حذف العميل. تحقق من الصلاحية وحاول مرة أخرى." };
    }
    if (!data) {
      return { success: false as const, error: "لم يتم حذف العميل؛ قد لا يتبع المؤسسة الحالية أو لا تملك صلاحية الحذف." };
    }

    revalidatePath("/customers");
    revalidatePath("/sales/new");
    return { success: true as const };
  } catch (error) {
    const message = error instanceof z.ZodError
      ? "معرف العميل غير صحيح"
      : error instanceof Error
        ? error.message
        : "تعذر حذف العميل. حاول مرة أخرى.";
    return { success: false as const, error: message };
  }
}

const SupplierSchema = z.object({
  id: z.string().uuid().optional(),
  code: z.string().trim().min(2).optional(),
  name_ar: z.string().trim().min(3, "اسم المورد مطلوب (3 أحرف على الأقل)."),
  supplier_type: z.string().trim().min(2).default("GENERAL"),
  phone: PhoneSchema,
  address: z.string().trim().nullable().optional(),
  tax_id: z.string().trim().nullable().optional(),
  commercial_reg: z.string().trim().nullable().optional(),
  is_active: z.boolean().default(true),
});

export type SupplierInput = z.input<typeof SupplierSchema>;

export async function saveSupplierAction(
  input: SupplierInput
): Promise<ActionResult<{ supplier: unknown }>> {
  const parsed = SupplierSchema.safeParse(input);
  if (!parsed.success) {
    return {
      success: false,
      message: getValidationMessage(parsed.error.issues, "يرجى مراجعة بيانات المورد المدخلة."),
    };
  }
  try {
    const validated = parsed.data;
    const guardError = validateEntityNameGuard(validated.name_ar, "مورد");
    if (guardError) return { success: false, message: guardError };
    const { supabase, profile } = await getAuthenticatedProfile();
    if (!hasPermission(profile, "purchases_create")) {
      return { success: false, message: "ليس لديك صلاحية إضافة الموردين أو تعديل بياناتهم." };
    }

    const { data: existingSuppliers } = await supabase
      .from("suppliers")
      .select("id, name_ar")
      .eq("organization_id", profile.organization_id);

    const normalizedName = validated.name_ar.trim().toLocaleLowerCase();
    const duplicate = (existingSuppliers || []).find(
      (s: any) => s.id !== validated.id && String(s.name_ar || "").trim().toLocaleLowerCase() === normalizedName
    );
    if (duplicate) {
      return { success: false, message: `يوجد مورد آخر مسجل بنفس الاسم «${validated.name_ar}»؛ لا يمكن تكرار اسم المورد.` };
    }

    const row = {
      organization_id: profile.organization_id,
      code: validated.id ? validated.code?.toUpperCase() : generateEntityCode("SUP"),
      name_ar: validated.name_ar.trim(),
      supplier_type: validated.supplier_type,
      phone: validated.phone,
      address: validated.address || null,
      tax_id: validated.tax_id || null,
      commercial_reg: validated.commercial_reg || null,
      is_active: validated.is_active,
    };

    const query = validated.id
      ? supabase.from("suppliers").update(row).eq("id", validated.id).eq("organization_id", profile.organization_id).select("*").single()
      : supabase.from("suppliers").insert(row).select("*").single();
    const { data, error } = await query;
    if (error || !data) {
      return { success: false, message: toArabicActionError(error, "تعذر حفظ بيانات المورد.") };
    }

    await supabase.from("audit_logs").insert({
      organization_id: profile.organization_id,
      user_id: profile.id,
      action: validated.id ? "UPDATE_SUPPLIER" : "CREATE_SUPPLIER",
      entity_name: "suppliers",
      entity_id: data.id,
      new_values: { name_ar: data.name_ar, code: data.code, phone: data.phone },
    });

    revalidatePath("/suppliers");
    return { success: true, supplier: data };
  } catch (err) {
    return { success: false, message: toArabicActionError(err, "تعذر حفظ بيانات المورد.") };
  }
}

export async function deactivateSupplierAction(supplierId: string) {
  const id = z.string().uuid().parse(supplierId);
  const { supabase, profile } = await getAuthenticatedProfile();
  if (profile.role_code !== "ADMIN") {
    throw new Error("حذف المورد متاح لمالك الحساب فقط");
  }
  const { error } = await supabase
    .from("suppliers")
    .update({ is_active: false, updated_at: new Date().toISOString() })
    .eq("id", id)
    .eq("organization_id", profile.organization_id);
  if (error) throw new Error(`فشل إيقاف المورد: ${error.message}`);
  revalidatePath("/suppliers");
  return { success: true };
}

type DeleteSupplierResult =
  | { success: true; archived: boolean }
  | { success: false; error: string };

export async function deleteSupplierAction(supplierId: string): Promise<DeleteSupplierResult> {
  const id = z.string().uuid().parse(supplierId);
  const { supabase, profile } = await getAuthenticatedProfile();
  if (profile.role_code !== "ADMIN") {
    return { success: false, error: "حذف المورد متاح لمالك الحساب فقط" };
  }

  const { data, error } = await supabase
    .from("suppliers")
    .delete()
    .eq("id", id)
    .eq("organization_id", profile.organization_id)
    .select("id")
    .maybeSingle();

  if (error?.code === "23503") {
    const { data: archived, error: archiveError } = await supabase
      .from("suppliers")
      .update({ is_active: false, updated_at: new Date().toISOString() })
      .eq("id", id)
      .eq("organization_id", profile.organization_id)
      .select("id")
      .maybeSingle();
    if (archiveError) return { success: false, error: `تعذر أرشفة المورد: ${archiveError.message}` };
    if (!archived) return { success: false, error: "تعذر الوصول للمورد لأرشفته" };
    revalidatePath("/suppliers");
    return { success: true, archived: true };
  }

  if (error) return { success: false, error: `فشل حذف المورد: ${error.message}` };
  if (!data) return { success: false, error: "لم يتم حذف المورد. تحقق من صلاحية الحذف وحاول مرة أخرى" };

  revalidatePath("/suppliers");
  return { success: true, archived: false };
}

const SupplierTransactionLineSchema = z.object({
  product_id: z.string().uuid(),
  product_name_snap: z.string().optional(),
  quantity: z.number().positive(),
  unit_id: z.string().uuid(),
  unit_price: z.number().min(0),
});

const SupplierTransactionSchema = z.object({
  supplier_id: z.string().uuid("يجب تحديد المورد"),
  warehouse_id: z.string().uuid().nullable().optional(),
  cashbox_id: z.string().uuid().nullable().optional(),
  tx_type: z.enum(["SUPPLIER_RETURN", "SCRAP_BARTER_OUT", "ADVANCE_PAYMENT", "BONUS_CREDIT", "SUPPLIER_REFUND"]),
  tx_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "تاريخ الحركة غير صحيح"),
  amount: z.number().min(0, "المبلغ غير صالح").default(0),
  notes: z.string().optional(),
  lines: z.array(SupplierTransactionLineSchema).default([]),
});

export type SupplierTransactionInput = z.input<typeof SupplierTransactionSchema>;

export async function cancelSupplierTransactionAction(
  transactionId: string,
  reason: string
): Promise<ActionResult<{ data: unknown }>> {
  const parsedId = z.string().uuid("معرف حركة المورد غير صحيح.").safeParse(transactionId);
  const parsedReason = z.string().trim().min(3, "سبب إلغاء حركة المورد مطلوب (3 أحرف على الأقل).").safeParse(reason);
  if (!parsedId.success) return { success: false, message: "معرف حركة المورد غير صحيح." };
  if (!parsedReason.success) return { success: false, message: "سبب إلغاء حركة المورد مطلوب (3 أحرف على الأقل)." };

  try {
    const { supabase, profile } = await getAuthenticatedProfile();
    if (!hasPermission(profile, "purchases_create") && !hasPermission(profile, "finance_payment")) {
      return { success: false, message: "ليس لديك صلاحية إلغاء حركة المورد." };
    }

    const { data, error } = await supabase.rpc("rpc_cancel_supplier_transaction", {
      p_tx_id: parsedId.data,
      p_reason: parsedReason.data,
    });
    if (error) {
      return { success: false, message: toArabicActionError(error, "تعذر إلغاء حركة المورد.") };
    }

    revalidatePath("/suppliers");
    revalidatePath("/purchases");
    revalidatePath("/finance");
    revalidatePath("/activity");
    revalidatePath("/");
    return {
      success: true,
      data,
      message: "تم إلغاء حركة المورد وعكس أثرها على الرصيد بنجاح.",
    };
  } catch (err) {
    return { success: false, message: toArabicActionError(err, "تعذر إلغاء حركة المورد.") };
  }
}

/**
 * Req #1: Two-way supplier transactions (Supplying AND Receiving returns, scrap/pallets barter, advance payments, refunds, and bonuses).
 */
export async function createSupplierTransactionAction(
  input: SupplierTransactionInput
): Promise<ActionResult<{ result: unknown }>> {
  const parsed = SupplierTransactionSchema.safeParse(input);
  if (!parsed.success) {
    return {
      success: false,
      message: getValidationMessage(parsed.error.issues, "يرجى مراجعة بيانات حركة المورد."),
    };
  }
  try {
    const validated = parsed.data;
    const { supabase, profile } = await getAuthenticatedProfile();

    if (!hasPermission(profile, "purchases_create") && !hasPermission(profile, "finance_payment")) {
      return { success: false, message: "ليس لديك صلاحية تنفيذ حركات الموردين." };
    }
    if ((validated.tx_type === "ADVANCE_PAYMENT" || validated.tx_type === "SUPPLIER_REFUND") && !validated.cashbox_id) {
      return { success: false, message: "يجب اختيار الخزينة أو البنك لتسجيل الدفعة أو الاسترداد." };
    }
    if ((validated.tx_type === "SUPPLIER_RETURN" || validated.tx_type === "SCRAP_BARTER_OUT") && (!validated.warehouse_id || validated.lines.length === 0)) {
      return { success: false, message: "يجب تحديد المخزن والأصناف لحركة إخراج البضاعة للمورد." };
    }
    if (validated.tx_type === "ADVANCE_PAYMENT" && validated.cashbox_id && validated.amount > 0) {
      const { data: box } = await supabase
        .from("cashboxes")
        .select("name_ar, current_balance")
        .eq("id", validated.cashbox_id)
        .eq("organization_id", profile.organization_id)
        .maybeSingle();
      if (!box) {
        return { success: false, message: "الخزينة أو البنك المحدد غير موجود بالمؤسسة الحالية." };
      }
      if (Number(box.current_balance || 0) < validated.amount) {
        return {
          success: false,
          message: `رصيد "${box.name_ar}" المتاح (${Number(box.current_balance || 0).toFixed(2)} ج.م.) لا يكفي لصرف الدفعة المقدمة (${validated.amount.toFixed(2)} ج.م.).`,
        };
      }
    }

    const { data, error } = await supabase.rpc("rpc_create_supplier_transaction", {
      p_org_id: profile.organization_id,
      p_supplier_id: validated.supplier_id,
      p_warehouse_id: validated.warehouse_id || null,
      p_cashbox_id: validated.cashbox_id || null,
      p_tx_type: validated.tx_type,
      p_tx_date: validated.tx_date,
      p_amount: validated.amount,
      p_notes: validated.notes || null,
      p_lines: validated.lines,
      p_created_by: profile.id,
    });

    if (error || !data) {
      return { success: false, message: toArabicActionError(error, "تعذر تنفيذ حركة المورد.") };
    }

    const txTypeLabels: Record<string, string> = {
      SUPPLIER_RETURN: "مرتجع بضاعة للمورد",
      SCRAP_BARTER_OUT: "توالف/خردة مقايضة",
      ADVANCE_PAYMENT: "دفعة مقدمة للمورد",
      BONUS_CREDIT: "إشعار دائن / بونص / خصم من المورد",
      SUPPLIER_REFUND: "استرداد مبلغ من المورد",
    };
    await supabase.from("audit_logs").insert({
      organization_id: profile.organization_id,
      user_id: profile.id,
      action: "CREATE_SUPPLIER_TX",
      entity_name: "supplier_transactions",
      entity_id: (data as any)?.tx_id || validated.supplier_id,
      new_values: {
        supplier_id: validated.supplier_id,
        tx_type: validated.tx_type,
        tx_label: txTypeLabels[validated.tx_type] || validated.tx_type,
        amount: validated.amount,
        tx_date: validated.tx_date,
        notes: validated.notes || null,
        tx_number: (data as any)?.tx_number || null,
      },
    });

    const txNumber = String((data as any)?.tx_number || "").trim();
    const txAmount = Number((data as any)?.total_amount ?? validated.amount ?? 0);
    const formattedAmount = Number.isFinite(txAmount) ? txAmount.toFixed(2) : "";
    const txLabel = txTypeLabels[validated.tx_type] || "حركة المورد";

    revalidatePath("/suppliers");
    revalidatePath("/inventory");
    revalidatePath("/finance");
    revalidatePath("/reports");
    revalidatePath("/activity");
    return {
      success: true,
      result: data,
      message: `تم تسجيل ${txLabel}${txNumber ? ` رقم ${txNumber}` : ""}${formattedAmount ? ` بمبلغ ${formattedAmount} ج.م` : ""} بنجاح.`,
    };
  } catch (err) {
    return { success: false, message: toArabicActionError(err, "تعذر تنفيذ حركة المورد.") };
  }
}

export async function listCoreMastersAction() {
  const { supabase, profile } = await getAuthenticatedProfile();
  const [customers, suppliers, products, categories, units, warehouses, branches] = await Promise.all([
    supabase.from("customers").select("*").eq("organization_id", profile.organization_id).order("name_ar"),
    supabase.from("suppliers").select("*").eq("organization_id", profile.organization_id).order("name_ar"),
    supabase.from("products").select("*, product_categories(name_ar), units(name_ar)").eq("organization_id", profile.organization_id).order("name_ar"),
    supabase.from("product_categories").select("*").eq("organization_id", profile.organization_id).order("name_ar"),
    supabase.from("units").select("*").order("name_ar"),
    supabase.from("warehouses").select("*").eq("organization_id", profile.organization_id).order("name_ar"),
    supabase.from("branches").select("*").eq("organization_id", profile.organization_id).order("name_ar"),
  ]);

  for (const result of [customers, suppliers, products, categories, units, warehouses, branches]) {
    if (result.error) throw new Error(`فشل تحميل البيانات الأساسية: ${result.error.message}`);
  }

  return {
    customers: customers.data ?? [],
    suppliers: suppliers.data ?? [],
    products: products.data ?? [],
    categories: categories.data ?? [],
    units: units.data ?? [],
    warehouses: warehouses.data ?? [],
    branches: branches.data ?? [],
  };
}
