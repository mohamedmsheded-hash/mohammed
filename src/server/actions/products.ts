"use server";

import { z } from "zod";
import { getAuthenticatedProfile, hasPermission } from "@/lib/supabase/auth";
import { revalidatePath } from "next/cache";
import { getValidationMessage, toArabicActionError, withSafeRevalidation, type ActionResult } from "@/lib/action-result";
import { generateEntityCode } from "@/server/services/entity-codes";
import { validateProductGuard, validateSizeGuard } from "@/lib/product-guards";

const UpdatePriceSchema = z.object({
  productId: z.string().uuid("معرف الصنف غير صحيح"),
  priceType: z.enum(["SALE_PRICE", "REPLACEMENT_COST", "WHOLESALE_PRICE", "SUPER_WHOLESALE_PRICE", "VIP_PRICE"]),
  newPrice: z.number().min(0, "السعر لا يمكن أن يكون سالباً"),
  reason: z.string().min(3, "يجب تحديد سبب تغيير السعر (مثال: زيادة أسعار المصنع)"),
  expectedOldPrice: z.number().optional(),
  expectedUpdatedAt: z.string().optional(),
});

export type UpdatePriceInput = z.input<typeof UpdatePriceSchema>;

export async function updateProductPriceAction(
  input: UpdatePriceInput
): Promise<ActionResult<{ productId: string; oldPrice: number; newPrice: number }>> {
  const parsed = UpdatePriceSchema.safeParse(input);
  if (!parsed.success) {
    return {
      success: false,
      message: getValidationMessage(parsed.error.issues, "يرجى مراجعة بيانات السعر المدخلة."),
    };
  }
  try {
    const validated = parsed.data;
    const priceGuardErr = validateProductGuard({
      name: "",
      prices: [validated.newPrice],
      enforceNoTestInProd: false,
    });
    if (priceGuardErr) {
      return { success: false, message: priceGuardErr };
    }
    const { supabase, profile } = await getAuthenticatedProfile();

    if (!hasPermission(profile, "pricing_edit")) {
      return { success: false, message: "ليس لديك صلاحية تعديل أسعار بيع المواد." };
    }

    const { data: product, error: fetchErr } = await supabase
      .from("products")
      .select("id, code, name_ar, current_sale_price, replacement_cost, wholesale_price, super_wholesale_price, vip_price, updated_at")
      .eq("id", validated.productId)
      .eq("organization_id", profile.organization_id)
      .single();

    if (fetchErr || !product) {
      return { success: false, message: "لم يتم العثور على الصنف المحدد." };
    }

    let oldPrice = product.current_sale_price;
    const updateData: Record<string, any> = { updated_at: new Date().toISOString() };

    switch (validated.priceType) {
      case "SALE_PRICE":
        oldPrice = product.current_sale_price;
        updateData.current_sale_price = validated.newPrice;
        break;
      case "REPLACEMENT_COST":
        oldPrice = product.replacement_cost;
        updateData.replacement_cost = validated.newPrice;
        break;
      case "WHOLESALE_PRICE":
        oldPrice = product.wholesale_price;
        updateData.wholesale_price = validated.newPrice;
        break;
      case "SUPER_WHOLESALE_PRICE":
        oldPrice = product.super_wholesale_price;
        updateData.super_wholesale_price = validated.newPrice;
        break;
      case "VIP_PRICE":
        oldPrice = product.vip_price;
        updateData.vip_price = validated.newPrice;
        break;
    }

    if (
      validated.expectedOldPrice !== undefined &&
      Math.abs(Number(oldPrice || 0) - Number(validated.expectedOldPrice)) > 0.001
    ) {
      return {
        success: false,
        message: "تم تعديل السعر من مستخدم آخر، أعد تحميل الصفحة ثم حاول مجدداً.",
      };
    }
    if (
      validated.expectedUpdatedAt &&
      product.updated_at &&
      product.updated_at !== validated.expectedUpdatedAt
    ) {
      return {
        success: false,
        message: "تم تعديل بيانات الصنف أو سعره من مستخدم آخر، أعد تحميل الصفحة ثم حاول مجدداً.",
      };
    }

    const { error: histErr } = await supabase.from("product_price_history").insert({
      product_id: validated.productId,
      price_type: validated.priceType,
      old_price: oldPrice || 0,
      new_price: validated.newPrice,
      reason: validated.reason,
      changed_by: profile.id,
      effective_at: new Date().toISOString(),
    });

    if (histErr) {
      return { success: false, message: toArabicActionError(histErr, "فشل تسجيل سجل تغير السعر.") };
    }

    let updateQuery = supabase
      .from("products")
      .update(updateData)
      .eq("id", validated.productId)
      .eq("organization_id", profile.organization_id);

    if (validated.expectedUpdatedAt) {
      updateQuery = updateQuery.eq("updated_at", validated.expectedUpdatedAt);
    }

    const { data: updatedRow, error: updateErr } = await updateQuery.select("id").maybeSingle();

    if (updateErr) {
      return { success: false, message: toArabicActionError(updateErr, "فشل تحديث سعر الصنف.") };
    }
    if (!updatedRow) {
      return { success: false, message: "تم تعديل السعر من مستخدم آخر، أعد تحميل الصفحة." };
    }

    await supabase.from("audit_logs").insert({
      organization_id: profile.organization_id,
      user_id: profile.id,
      action: "PRICE_CHANGE",
      entity_name: "products",
      entity_id: validated.productId,
      old_values: { product_name: product.name_ar, price_type: validated.priceType, price: Number(oldPrice || 0) },
      new_values: { product_name: product.name_ar, price_type: validated.priceType, price: validated.newPrice, reason: validated.reason },
    });

    revalidatePath("/products");
    revalidatePath("/inventory");
    revalidatePath("/sales/new");
    revalidatePath("/activity");
    revalidatePath("/");

    return {
      success: true,
      productId: validated.productId,
      oldPrice: Number(oldPrice || 0),
      newPrice: validated.newPrice,
      message: `تم تحديث سعر «${product.name_ar}» بنجاح من ${Number(oldPrice || 0).toFixed(2)} إلى ${validated.newPrice.toFixed(2)} ج.م.`,
    };
  } catch (err) {
    return { success: false, message: toArabicActionError(err, "تعذر تحديث سعر الصنف.") };
  }
}

const CreateProductSchema = z.object({
  organization_id: z.string().uuid("معرف المؤسسة غير صحيح."),
  category_id: z.string().uuid("يجب اختيار تصنيف."),
  brand_id: z.string().uuid().nullable().optional(),
  code: z.string().min(2).optional(),
  barcode: z.string().trim().max(80).nullable().optional(),
  name_ar: z.string().trim().min(3, "اسم الصنف بالعربية مطلوب (3 أحرف على الأقل)."),
  base_unit_id: z.string().uuid("يجب اختيار وحدة الأساس."),
  steel_diameter_mm: z.number().min(0, "القطر لا يمكن أن يكون سالباً.").nullable().optional(),
  nominal_weight_per_m: z.number().nullable().optional(),
  bag_weight_kg: z.number().positive("وزن الشيكارة يجب أن يكون موجباً.").nullable().optional(),
  bars_per_ton: z.number().nullable().optional(),
  default_warehouse_id: z.string().uuid().nullable().optional(),
  is_bulk: z.boolean().default(false),
  current_sale_price: z.number().positive("سعر البيع القطاعي يجب أن يكون أكبر من الصفر."),
  wholesale_price: z.number().min(0, "سعر الجملة لا يمكن أن يكون سالباً.").default(0),
  super_wholesale_price: z.number().min(0, "سعر نصف الجملة لا يمكن أن يكون سالباً.").default(0),
  vip_price: z.number().min(0, "سعر VIP لا يمكن أن يكون سالباً.").default(0),
  replacement_cost: z.number().min(0, "تكلفة التوريد لا يمكن أن تكون سالبة.").default(0),
  vat_exempt: z.boolean().default(false),
  vat_rate_override: z.number().min(0, "نسبة الضريبة لا يمكن أن تقل عن 0%.").max(100, "نسبة الضريبة لا يمكن أن تتجاوز 100%.").nullable().optional(),
  min_reorder_qty: z.number().min(0, "حد إعادة الطلب لا يمكن أن يكون سالباً.").default(0),
});

export type CreateProductInput = z.input<typeof CreateProductSchema>;

export async function createProductAction(
  input: CreateProductInput
): Promise<ActionResult<{ product: unknown }>> {
  const parsed = CreateProductSchema.safeParse(input);
  if (!parsed.success) {
    return {
      success: false,
      message: getValidationMessage(parsed.error.issues, "يرجى مراجعة بيانات الصنف المدخلة."),
    };
  }
  try {
    const validated = parsed.data;
    const guardError = validateProductGuard({
      name: validated.name_ar,
      code: validated.code,
      barcode: validated.barcode,
      prices: [
        validated.current_sale_price,
        validated.wholesale_price,
        validated.super_wholesale_price,
        validated.vip_price,
        validated.replacement_cost,
      ],
      enforceNoTestInProd: true,
    });
    if (guardError) {
      return { success: false, message: guardError };
    }
    const { supabase, profile } = await getAuthenticatedProfile();

    if (validated.organization_id !== profile.organization_id) {
      return { success: false, message: "لا يمكن إضافة صنف لمؤسسة أخرى." };
    }
    if (!hasPermission(profile, "pricing_add_product")) {
      return { success: false, message: "ليس لديك صلاحية إضافة أصناف جديدة للكتالوج." };
    }

    const { data, error } = await supabase
      .from("products")
      .insert({
        organization_id: validated.organization_id,
        category_id: validated.category_id,
        brand_id: validated.brand_id || null,
        code: generateEntityCode("PRD"),
        barcode: validated.barcode?.trim() || null,
        name_ar: validated.name_ar.trim(),
        base_unit_id: validated.base_unit_id,
        steel_diameter_mm: validated.steel_diameter_mm || null,
        nominal_weight_per_m: validated.nominal_weight_per_m || null,
        bag_weight_kg: validated.bag_weight_kg || null,
        bars_per_ton: validated.bars_per_ton || null,
        default_warehouse_id: validated.default_warehouse_id || null,
        is_bulk: validated.is_bulk,
        current_sale_price: validated.current_sale_price,
        wholesale_price: validated.wholesale_price > 0 ? validated.wholesale_price : Number((validated.current_sale_price * 0.985).toFixed(2)),
        super_wholesale_price: validated.super_wholesale_price > 0 ? validated.super_wholesale_price : Number((validated.current_sale_price * 0.97).toFixed(2)),
        vip_price: validated.vip_price > 0 ? validated.vip_price : Number((validated.current_sale_price * 0.96).toFixed(2)),
        replacement_cost: validated.replacement_cost,
        vat_exempt: validated.vat_exempt,
        vat_rate_override: validated.vat_rate_override ?? null,
        min_reorder_qty: validated.min_reorder_qty,
        is_active: true,
      })
      .select("id, code, name_ar")
      .single();

    if (error || !data) {
      if (error?.code === "23505") {
        return { success: false, message: "تعذر إنشاء كود أو باركود فريد للصنف؛ تحقق من عدم تكرار الباركود." };
      }
      return { success: false, message: toArabicActionError(error, "فشل إضافة الصنف.") };
    }

    await supabase.from("audit_logs").insert({
      organization_id: profile.organization_id,
      user_id: profile.id,
      action: "CREATE_PRODUCT",
      entity_name: "products",
      entity_id: data.id,
      new_values: { code: data.code, name_ar: data.name_ar, sale_price: validated.current_sale_price, replacement_cost: validated.replacement_cost },
    });

    revalidatePath("/products");
    revalidatePath("/sales/new");
    revalidatePath("/activity");
    return { success: true, product: data };
  } catch (err) {
    return { success: false, message: toArabicActionError(err, "تعذر إضافة الصنف.") };
  }
}

const ProductTaxSchema = z.object({
  productId: z.string().uuid("معرف الصنف غير صحيح"),
  vat_exempt: z.boolean(),
  vat_rate_override: z.number().min(0).max(100).nullable(),
});

export async function updateProductTaxAction(input: z.input<typeof ProductTaxSchema>) {
  const validated = ProductTaxSchema.parse(input);
  const { supabase, profile } = await getAuthenticatedProfile();

  if (!hasPermission(profile, "pricing_edit")) {
    throw new Error("ليس لديك صلاحية تعديل إعدادات ضريبة الأصناف");
  }

  const { data: previousProduct, error: previousProductError } = await supabase
    .from("products")
    .select("name_ar,vat_exempt,vat_rate_override")
    .eq("id", validated.productId)
    .eq("organization_id", profile.organization_id)
    .single();
  if (previousProductError || !previousProduct) throw new Error("الصنف غير موجود في المؤسسة الحالية");

  const { data, error } = await supabase
    .from("products")
    .update({
      vat_exempt: validated.vat_exempt,
      vat_rate_override: validated.vat_rate_override,
      updated_at: new Date().toISOString(),
    })
    .eq("id", validated.productId)
    .eq("organization_id", profile.organization_id)
    .select("id")
    .maybeSingle();

  if (error) throw new Error(`فشل حفظ ضريبة الصنف: ${error.message}`);
  if (!data) throw new Error("لم يتم تحديث الصنف؛ تحقق من المؤسسة والصلاحية ثم أعد المحاولة");

  const { error: auditError } = await supabase.from("audit_logs").insert({
    organization_id: profile.organization_id,
    user_id: profile.id,
    action: "UPDATE_PRODUCT_TAX",
    entity_name: "products",
    entity_id: validated.productId,
    old_values: {
      product_name_snap: previousProduct.name_ar,
      vat_exempt: previousProduct.vat_exempt,
      vat_rate_override: previousProduct.vat_rate_override,
    },
    new_values: {
      product_name_snap: previousProduct.name_ar,
      vat_exempt: validated.vat_exempt,
      vat_rate_override: validated.vat_rate_override,
    },
  });
  if (auditError) throw new Error("تم حفظ الضريبة لكن تعذر تسجيل التغيير في سجل النشاط");

  revalidatePath("/products");
  revalidatePath("/sales/new");
  revalidatePath("/activity");
  return { success: true };
}

export async function deactivateProductAction(productId: string) {
  const id = z.string().uuid("معرف الصنف غير صحيح").parse(productId);
  const { supabase, profile } = await getAuthenticatedProfile();

  if (!hasPermission(profile, "admin_system_settings")) {
    throw new Error("إيقاف الأصناف متاح للمسؤول المخوّل فقط");
  }

  const { data, error } = await supabase
    .from("products")
    .update({ is_active: false, updated_at: new Date().toISOString() })
    .eq("id", id)
    .eq("organization_id", profile.organization_id)
    .eq("is_active", true)
    .select("id")
    .maybeSingle();

  if (error) throw new Error(`فشل إيقاف الصنف: ${error.message}`);
  if (!data) throw new Error("لم يتم إيقاف الصنف؛ قد لا يتبع المؤسسة الحالية أو لم تعد حالته نشطة");

  return withSafeRevalidation(
    { success: true },
    () => {
      revalidatePath("/products");
      revalidatePath("/inventory");
      revalidatePath("/sales/new");
      revalidatePath("/");
    }
  );
}

export async function reactivateProductAction(productId: string) {
  const id = z.string().uuid("معرف الصنف غير صحيح").parse(productId);
  const { supabase, profile } = await getAuthenticatedProfile();

  if (!hasPermission(profile, "admin_system_settings")) {
    throw new Error("تفعيل الأصناف متاح للمسؤول المخوّل فقط");
  }

  const { data, error } = await supabase
    .from("products")
    .update({ is_active: true, updated_at: new Date().toISOString() })
    .eq("id", id)
    .eq("organization_id", profile.organization_id)
    .eq("is_active", false)
    .select("id")
    .maybeSingle();

  if (error) throw new Error(`فشل تفعيل الصنف: ${error.message}`);
  if (!data) throw new Error("لم يتم تفعيل الصنف؛ قد لا يتبع المؤسسة الحالية أو أنه نشط بالفعل");

  return withSafeRevalidation(
    { success: true },
    () => {
      revalidatePath("/products");
      revalidatePath("/inventory");
      revalidatePath("/sales/new");
      revalidatePath("/");
    }
  );
}

export async function getProductRelationsSummaryAction(productId: string): Promise<ActionResult<{
  stockQty: number;
  openReservationsCount: number;
  purchasesCount: number;
  salesCount: number;
  movementsCount: number;
  reasons: string[];
}>> {
  const parsedId = z.string().uuid("معرف الصنف غير صحيح.").safeParse(productId);
  if (!parsedId.success) return { success: false, message: "معرف الصنف غير صحيح." };
  try {
    const { supabase, profile } = await getAuthenticatedProfile();
    const pid = parsedId.data;
    const [balRes, resRes, grRes, invRes, movRes] = await Promise.all([
      supabase.from("stock_balances").select("balance").eq("organization_id", profile.organization_id).eq("product_id", pid),
      supabase.from("reservation_lines").select("id, reservations!inner(status)").eq("product_id", pid).in("reservations.status", ["RESERVED", "PARTIAL_DELIVERY"]),
      supabase.from("goods_receipt_lines").select("id", { count: "exact", head: true }).eq("product_id", pid),
      supabase.from("sales_invoice_lines").select("id", { count: "exact", head: true }).eq("product_id", pid),
      supabase.from("stock_movements").select("id", { count: "exact", head: true }).eq("organization_id", profile.organization_id).eq("product_id", pid),
    ]);
    const stockQty = Number((balRes.data || []).reduce((s: number, r: any) => s + Number(r.balance || 0), 0).toFixed(3));
    const openReservationsCount = (resRes.data || []).length;
    const purchasesCount = grRes.count || 0;
    const salesCount = invRes.count || 0;
    const movementsCount = movRes.count || 0;
    const reasons: string[] = [];
    if (stockQty !== 0) reasons.push(`رصيد مخزون فعلي (${stockQty})`);
    if (openReservationsCount > 0) reasons.push(`${openReservationsCount} حجز مفتوح`);
    if (purchasesCount > 0) reasons.push(`${purchasesCount} سطر مشتريات / استلام`);
    if (salesCount > 0) reasons.push(`${salesCount} سطر فواتير بيع`);
    if (movementsCount > 0) reasons.push(`${movementsCount} حركة مخزون (تحويل/تسوية/استلام)`);
    return {
      success: true,
      stockQty,
      openReservationsCount,
      purchasesCount,
      salesCount,
      movementsCount,
      reasons,
    };
  } catch (err) {
    return { success: false, message: toArabicActionError(err, "تعذر فحص ارتباطات الصنف.") };
  }
}

export async function deleteProductAction(productId: string): Promise<ActionResult> {
  const parsedId = z.string().uuid("معرف الصنف غير صحيح.").safeParse(productId);
  if (!parsedId.success) return { success: false, message: "معرف الصنف غير صحيح." };
  try {
    const { supabase, profile } = await getAuthenticatedProfile();
    if (!hasPermission(profile, "admin_system_settings")) {
      return { success: false, message: "حذف الأصناف متاح للمسؤول المخوّل فقط." };
    }

    const { data: existing } = await supabase
      .from("products")
      .select("id, code, name_ar")
      .eq("id", parsedId.data)
      .eq("organization_id", profile.organization_id)
      .maybeSingle();
    if (!existing) {
      return { success: false, message: "الصنف غير موجود بالمؤسسة الحالية." };
    }

    const relations = await getProductRelationsSummaryAction(parsedId.data);
    if (relations.success && relations.reasons.length > 0) {
      return {
        success: false,
        message: `لا يمكن حذف الصنف «${existing.name_ar}» لارتباطه بـ: ${relations.reasons.join("، ")}. يمكنك إيقافه بدل الحذف.`,
      };
    }

    const { data, error } = await supabase
      .from("products")
      .delete()
      .eq("id", parsedId.data)
      .eq("organization_id", profile.organization_id)
      .select("id")
      .maybeSingle();

    if (error?.code === "23503") {
      return {
        success: false,
        message: "لا يمكن حذف الصنف لارتباطه بفواتير أو مشتريات أو حركات مخزون سابقة؛ يمكنك إيقافه بدل الحذف.",
      };
    }
    if (error) {
      return { success: false, message: toArabicActionError(error, "تعذر حذف الصنف. تحقق من الصلاحية وحاول مرة أخرى.") };
    }
    if (!data) {
      return { success: false, message: "لم يتم حذف الصنف؛ قد لا تملك صلاحية الحذف أو ارتبط بحركات أخرى." };
    }

    await supabase.from("audit_logs").insert({
      organization_id: profile.organization_id,
      user_id: profile.id,
      action: "DELETE_PRODUCT",
      entity_name: "products",
      entity_id: parsedId.data,
      old_values: { code: existing.code, name_ar: existing.name_ar },
    });

    revalidatePath("/products");
    revalidatePath("/inventory");
    revalidatePath("/sales/new");
    revalidatePath("/");
    return { success: true, message: `تم حذف الصنف «${existing.name_ar}» بنجاح.` };
  } catch (err) {
    return { success: false, message: toArabicActionError(err, "تعذر حذف الصنف.") };
  }
}

const ProductSizeSchema = z.object({
  id: z.string().uuid().optional(),
  product_id: z.string().uuid("معرف الصنف غير صحيح."),
  warehouse_id: z.string().uuid("يجب اختيار المخزن عند إدخال رصيد للمقاس.").nullable().optional(),
  size_label: z.string().trim().min(1, "اسم المقاس مطلوب (مثال: 12 مم).").max(80),
  diameter_mm: z.number().min(0, "القطر لا يمكن أن يكون سالباً.").nullable().optional(),
  bag_weight_kg: z.number().positive("وزن الشيكارة يجب أن يكون أكبر من الصفر.").nullable().optional(),
  stock_qty: z.number().min(0, "الرصيد لا يمكن أن يكون سالباً.").default(0),
  sort_order: z.number().int().min(0).default(0),
  is_active: z.boolean().default(true),
});

export async function saveProductSizeAction(
  input: z.input<typeof ProductSizeSchema>
): Promise<ActionResult<{ size: unknown }>> {
  const parsed = ProductSizeSchema.safeParse(input);
  if (!parsed.success) {
    return {
      success: false,
      message: getValidationMessage(parsed.error.issues, "يرجى مراجعة بيانات المقاس."),
    };
  }
  try {
    const validated = parsed.data;
    const sizeGuardErr = validateSizeGuard(validated.size_label);
    if (sizeGuardErr) {
      return { success: false, message: sizeGuardErr };
    }
    const { supabase, profile } = await getAuthenticatedProfile();
    if (!hasPermission(profile, "pricing_edit") && !hasPermission(profile, "pricing_add_product") && !hasPermission(profile, "admin_system_settings")) {
      return { success: false, message: "ليس لديك صلاحية إدارة مقاسات الأصناف." };
    }

    const { data: prodRow } = await supabase
      .from("products")
      .select("id, base_unit_id, default_warehouse_id")
      .eq("id", validated.product_id)
      .eq("organization_id", profile.organization_id)
      .maybeSingle();

    if (!prodRow) {
      return { success: false, message: "الصنف غير موجود بالمؤسسة الحالية." };
    }

    let previousStock = 0;
    if (validated.id) {
      const { data: existingSize } = await supabase
        .from("product_sizes")
        .select("stock_qty")
        .eq("id", validated.id)
        .eq("organization_id", profile.organization_id)
        .maybeSingle();
      previousStock = Number(existingSize?.stock_qty || 0);
    }

    const stockDelta = Number((validated.stock_qty - previousStock).toFixed(3));
    if (stockDelta !== 0 && !validated.warehouse_id) {
      return {
        success: false,
        message: "عند تحديد رصيد افتتاحي أو تعديل كمية المقاس، يجب اختيار المخزن الذي يُرحّل عليه الرصيد.",
      };
    }

    const payload = {
      organization_id: profile.organization_id,
      product_id: validated.product_id,
      size_label: validated.size_label,
      diameter_mm: validated.diameter_mm ?? null,
      bag_weight_kg: validated.bag_weight_kg ?? null,
      stock_qty: previousStock,
      sort_order: validated.sort_order,
      is_active: validated.is_active,
      updated_at: new Date().toISOString(),
    };

    const query = validated.id
      ? supabase
          .from("product_sizes")
          .update({
            size_label: payload.size_label,
            diameter_mm: payload.diameter_mm,
            bag_weight_kg: payload.bag_weight_kg,
            sort_order: payload.sort_order,
            is_active: payload.is_active,
            updated_at: payload.updated_at,
          })
          .eq("id", validated.id)
          .eq("organization_id", profile.organization_id)
          .select("*")
          .single()
      : supabase.from("product_sizes").insert(payload).select("*").single();

    const { data, error } = await query;
    if (error || !data) {
      if (error?.code === "23505") {
        return { success: false, message: `المقاس «${validated.size_label}» مسجل مسبقاً لهذا الصنف.` };
      }
      return { success: false, message: toArabicActionError(error, "تعذر حفظ بيانات المقاس.") };
    }

    if (stockDelta !== 0 && validated.warehouse_id) {
      const { error: adjError } = await supabase.rpc("rpc_adjust_stock_atomic", {
        p_organization_id: profile.organization_id,
        p_warehouse_id: validated.warehouse_id,
        p_product_id: validated.product_id,
        p_entered_unit_id: prodRow.base_unit_id,
        p_adjustment_type: stockDelta > 0 ? "ADD" : "SUB",
        p_entered_quantity: Math.abs(stockDelta),
        p_reason: validated.id
          ? `تعديل رصيد مقاس (${validated.size_label})`
          : `رصيد افتتاحي لمقاس (${validated.size_label})`,
        p_product_size_id: data.id,
      });

      if (adjError) {
        if (!validated.id) {
          await supabase.from("product_sizes").delete().eq("id", data.id);
        }
        return { success: false, message: toArabicActionError(adjError, "تعذر ترحيل رصيد المقاس إلى المخزن المحدد.") };
      }
    }

    revalidatePath("/products");
    revalidatePath("/sales/new");
    revalidatePath("/inventory");
    revalidatePath("/reports");
    return {
      success: true,
      size: data,
      message: stockDelta !== 0
        ? `تم حفظ المقاس «${validated.size_label}» وترحيل الرصيد للمخزن بنجاح.`
        : `تم حفظ المقاس «${validated.size_label}» بنجاح.`,
    };
  } catch (err) {
    return { success: false, message: toArabicActionError(err, "تعذر حفظ بيانات المقاس.") };
  }
}

export async function deleteProductSizeAction(sizeId: string): Promise<ActionResult> {
  try {
    const parsedId = z.string().uuid("معرف المقاس غير صحيح.").safeParse(sizeId);
    if (!parsedId.success) return { success: false, message: "معرف المقاس غير صحيح." };
    const { supabase, profile } = await getAuthenticatedProfile();
    if (!hasPermission(profile, "pricing_edit") && !hasPermission(profile, "admin_system_settings")) {
      return { success: false, message: "ليس لديك صلاحية حذف المقاسات." };
    }
    const { error } = await supabase
      .from("product_sizes")
      .delete()
      .eq("id", parsedId.data)
      .eq("organization_id", profile.organization_id);

    if (error) return { success: false, message: toArabicActionError(error, "تعذر حذف المقاس؛ قد يكون مرتبطاً بفواتير أو حركات سابقة.") };
    revalidatePath("/products");
    revalidatePath("/sales/new");
    return { success: true };
  } catch (err) {
    return { success: false, message: toArabicActionError(err, "تعذر حذف المقاس.") };
  }
}

export async function updateBrandBagWeightAction(params: {
  brand_id: string;
  default_bag_weight_kg: number | null;
}): Promise<ActionResult> {
  try {
    const schema = z.object({
      brand_id: z.string().uuid("معرف الشركة غير صحيح."),
      default_bag_weight_kg: z.number().positive("وزن الشيكارة يجب أن يكون أكبر من الصفر.").nullable(),
    });
    const parsed = schema.safeParse(params);
    if (!parsed.success) {
      return { success: false, message: getValidationMessage(parsed.error.issues, "بيانات وزن الشيكارة للشركة غير صحيحة.") };
    }
    const { supabase, profile } = await getAuthenticatedProfile();
    if (!hasPermission(profile, "pricing_edit") && !hasPermission(profile, "admin_system_settings")) {
      return { success: false, message: "ليس لديك صلاحية تعديل وزن الشيكارة للشركة." };
    }
    const { error } = await supabase
      .from("brands")
      .update({ default_bag_weight_kg: parsed.data.default_bag_weight_kg })
      .eq("id", parsed.data.brand_id)
      .eq("organization_id", profile.organization_id);

    if (error) return { success: false, message: toArabicActionError(error, "تعذر تحديث وزن الشيكارة للشركة.") };

    await supabase
      .from("products")
      .update({ bag_weight_kg: parsed.data.default_bag_weight_kg, updated_at: new Date().toISOString() })
      .eq("brand_id", parsed.data.brand_id)
      .eq("organization_id", profile.organization_id);

    revalidatePath("/products");
    revalidatePath("/sales/new");
    return { success: true };
  } catch (err) {
    return { success: false, message: toArabicActionError(err, "تعذر تحديث وزن الشيكارة للشركة.") };
  }
}

export async function updateProductSettingsAction(params: {
  product_id: string;
  brand_id?: string | null;
  bag_weight_kg?: number | null;
  min_reorder_qty?: number | null;
  barcode?: string | null;
  name_ar?: string;
}): Promise<ActionResult> {
  try {
    const schema = z.object({
      product_id: z.string().uuid("معرف الصنف غير صحيح."),
      brand_id: z.string().uuid().nullable().optional(),
      bag_weight_kg: z.number().positive("وزن الشيكارة يجب أن يكون أكبر من الصفر.").nullable().optional(),
      min_reorder_qty: z.number().min(0, "حد إعادة الطلب لا يمكن أن يكون سالباً.").nullable().optional(),
      barcode: z.string().trim().max(80).nullable().optional(),
      name_ar: z.string().trim().min(2, "اسم الصنف مطلوب.").optional(),
    });
    const parsed = schema.safeParse(params);
    if (!parsed.success) {
      return { success: false, message: getValidationMessage(parsed.error.issues, "بيانات إعدادات الصنف غير صحيحة.") };
    }
    if (parsed.data.name_ar !== undefined || parsed.data.barcode !== undefined) {
      const nameGuardErr = validateProductGuard({
        name: parsed.data.name_ar ?? "",
        barcode: parsed.data.barcode,
        enforceNoTestInProd: true,
      });
      if (nameGuardErr) {
        return { success: false, message: nameGuardErr };
      }
    }
    const { supabase, profile } = await getAuthenticatedProfile();
    if (!hasPermission(profile, "pricing_edit") && !hasPermission(profile, "admin_system_settings")) {
      return { success: false, message: "ليس لديك صلاحية تعديل إعدادات الصنف." };
    }
    const updates: Record<string, unknown> = { updated_at: new Date().toISOString() };
    if (parsed.data.brand_id !== undefined) updates.brand_id = parsed.data.brand_id;
    if (parsed.data.bag_weight_kg !== undefined) updates.bag_weight_kg = parsed.data.bag_weight_kg;
    if (parsed.data.min_reorder_qty !== undefined && parsed.data.min_reorder_qty !== null) {
      updates.min_reorder_qty = parsed.data.min_reorder_qty;
    }
    if (parsed.data.barcode !== undefined) updates.barcode = parsed.data.barcode?.trim() || null;
    if (parsed.data.name_ar !== undefined) updates.name_ar = parsed.data.name_ar;

    const { error } = await supabase
      .from("products")
      .update(updates)
      .eq("id", parsed.data.product_id)
      .eq("organization_id", profile.organization_id);

    if (error) {
      if (error.code === "23505") {
        return { success: false, message: "الباركود المدخل مستخدم بالفعل لصنف آخر." };
      }
      return { success: false, message: toArabicActionError(error, "تعذر تحديث إعدادات الصنف.") };
    }

    revalidatePath("/products");
    revalidatePath("/inventory");
    revalidatePath("/sales/new");
    revalidatePath("/");
    return { success: true, message: "تم حفظ إعدادات الصنف بنجاح." };
  } catch (err) {
    return { success: false, message: toArabicActionError(err, "تعذر تحديث إعدادات الصنف.") };
  }
}
