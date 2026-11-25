"use server";

import { z } from "zod";
import { getAuthenticatedProfile, hasPermission } from "@/lib/supabase/auth";
import { revalidatePath } from "next/cache";

const UpdatePriceSchema = z.object({
  productId: z.string().uuid("معرف الصنف غير صحيح"),
  priceType: z.enum(["SALE_PRICE", "REPLACEMENT_COST", "WHOLESALE_PRICE", "SUPER_WHOLESALE_PRICE", "VIP_PRICE"]),
  newPrice: z.number().min(0, "السعر لا يمكن أن يكون سالباً"),
  reason: z.string().min(3, "يجب تحديد سبب تغيير السعر (مثال: زيادة أسعار المصنع)"),
});

export type UpdatePriceInput = z.input<typeof UpdatePriceSchema>;

export async function updateProductPriceAction(input: UpdatePriceInput) {
  const validated = UpdatePriceSchema.parse(input);
  const { supabase, profile } = await getAuthenticatedProfile();

  if (!hasPermission(profile, "pricing_edit")) {
    throw new Error("ليس لديك صلاحية تعديل أسعار بيع المواد");
  }

  const { data: product, error: fetchErr } = await supabase
    .from("products")
    .select("id, code, name_ar, current_sale_price, replacement_cost, wholesale_price, super_wholesale_price, vip_price")
    .eq("id", validated.productId)
    .single();

  if (fetchErr || !product) {
    throw new Error("لم يتم العثور على الصنف المحدد");
  }

  let oldPrice = product.current_sale_price;
  let updateData: Record<string, any> = { updated_at: new Date().toISOString() };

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
    throw new Error(`فشل تسجيل سجل تغير السعر: ${histErr.message}`);
  }

  const { error: updateErr } = await supabase
    .from("products")
    .update(updateData)
    .eq("id", validated.productId);

  if (updateErr) {
    throw new Error(`فشل تحديث سعر الصنف: ${updateErr.message}`);
  }

  revalidatePath("/products");
  revalidatePath("/inventory");
  revalidatePath("/sales/new");
  revalidatePath("/");

  return { success: true, productId: validated.productId, oldPrice, newPrice: validated.newPrice };
}

const CreateProductSchema = z.object({
  organization_id: z.string().uuid(),
  category_id: z.string().uuid("يجب اختيار تصنيف"),
  brand_id: z.string().uuid().nullable().optional(),
  code: z.string().min(2, "كود الصنف مطلوب"),
  barcode: z.string().nullable().optional(),
  name_ar: z.string().min(3, "اسم الصنف بالعربية مطلوب"),
  base_unit_id: z.string().uuid("يجب اختيار وحدة الأساس"),
  steel_diameter_mm: z.number().nullable().optional(),
  nominal_weight_per_m: z.number().nullable().optional(),
  bag_weight_kg: z.number().nullable().optional(),
  bars_per_ton: z.number().nullable().optional(),
  default_warehouse_id: z.string().uuid().nullable().optional(),
  is_bulk: z.boolean().default(false),
  current_sale_price: z.number().min(0).default(0),
  wholesale_price: z.number().min(0).default(0),
  super_wholesale_price: z.number().min(0).default(0),
  vip_price: z.number().min(0).default(0),
  replacement_cost: z.number().min(0).default(0),
  min_reorder_qty: z.number().min(0).default(0),
});

export type CreateProductInput = z.input<typeof CreateProductSchema>;

export async function createProductAction(input: CreateProductInput) {
  const validated = CreateProductSchema.parse(input);
  const { supabase, profile } = await getAuthenticatedProfile();

  if (validated.organization_id !== profile.organization_id) {
    throw new Error("لا يمكن إضافة صنف لمؤسسة أخرى");
  }
  if (!hasPermission(profile, "pricing_add_product")) {
    throw new Error("ليس لديك صلاحية إضافة أصناف جديدة للكتالوج");
  }

  const { data, error } = await supabase
    .from("products")
    .insert({
      organization_id: validated.organization_id,
      category_id: validated.category_id,
      brand_id: validated.brand_id || null,
      code: validated.code.toUpperCase().trim(),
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
      wholesale_price: validated.wholesale_price || Number((validated.current_sale_price * 0.985).toFixed(2)),
      super_wholesale_price: validated.super_wholesale_price || Number((validated.current_sale_price * 0.97).toFixed(2)),
      vip_price: validated.vip_price || Number((validated.current_sale_price * 0.96).toFixed(2)),
      replacement_cost: validated.replacement_cost,
      min_reorder_qty: validated.min_reorder_qty,
      is_active: true,
    })
    .select("id, code, name_ar")
    .single();

  if (error) {
    if (error.code === "23505") {
      throw new Error(`كود الصنف (${validated.code}) مسجل بالفعل لمادة أخرى`);
    }
    throw new Error(`فشل إضافة الصنف: ${error.message}`);
  }

  revalidatePath("/products");
  revalidatePath("/sales/new");
  return { success: true, product: data };
}
