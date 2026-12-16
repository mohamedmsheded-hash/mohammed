"use server";

import { z } from "zod";
import { revalidatePath } from "next/cache";
import { getAuthenticatedProfile, hasPermission } from "@/lib/supabase/auth";
import { toArabicActionError, type ActionResult } from "@/lib/action-result";
import { ExcelEngine, DryRunResult } from "@/server/services/excel-engine";

const ImportRowsSchema = z.array(z.record(z.string(), z.unknown())).min(1, "الملف لا يحتوي على صفوف.").max(10000);

const normalizeArabic = (value: string) =>
  value
    .replace(/[أإآ]/g, "ا")
    .replace(/ة/g, "ه")
    .replace(/ى/g, "ي")
    .replace(/\s+/g, " ")
    .trim()
    .toLocaleLowerCase();

export async function simulateProductsDryRunAction(rawRows: any[]): Promise<DryRunResult> {
  if (!Array.isArray(rawRows) || rawRows.length === 0) {
    throw new Error("الملف فارغ أو لا يحتوي على صفوف بيانات صالحة");
  }
  return ExcelEngine.validateProductsData(rawRows);
}

export async function simulateOpeningStockDryRunAction(rawRows: any[]): Promise<DryRunResult> {
  if (!Array.isArray(rawRows) || rawRows.length === 0) {
    throw new Error("الملف فارغ أو لا يحتوي على صفوف بيانات صالحة");
  }
  return ExcelEngine.validateOpeningStockData(rawRows);
}

export async function importProductsAction(
  input: unknown[]
): Promise<ActionResult<{ importedCount: number; skippedCount: number; mappingErrors: string[]; openingPostedCount: number }>> {
  const parsed = ImportRowsSchema.safeParse(input);
  if (!parsed.success) {
    return { success: false, message: "لا توجد صفوف صالحة للاستيراد." };
  }
  try {
    const { supabase, profile } = await getAuthenticatedProfile();

    if (!hasPermission(profile, "pricing_add_product") || !hasPermission(profile, "pricing_edit")) {
      return { success: false, message: "ليس لديك صلاحية إضافة الأصناف وأسعارها من ملف Excel." };
    }

    const dryRun = ExcelEngine.validateProductsData(parsed.data);
    if (dryRun.validCount === 0) {
      return { success: false, message: "لا توجد صفوف صالحة للاستيراد؛ راجع الأخطاء الظاهرة أولاً." };
    }

    const [{ data: categories, error: categoriesError }, { data: units, error: unitsError }, { data: warehouses }] = await Promise.all([
      supabase.from("product_categories").select("id,code,name_ar").eq("organization_id", profile.organization_id),
      supabase.from("units").select("id,code,name_ar"),
      supabase.from("warehouses").select("id,code,name_ar").eq("organization_id", profile.organization_id).eq("is_active", true),
    ]);
    if (categoriesError) return { success: false, message: `تعذر تحميل تصنيفات الأصناف: ${categoriesError.message}` };
    if (unitsError) return { success: false, message: `تعذر تحميل وحدات القياس: ${unitsError.message}` };

    const categoryMap = new Map<string, string>();
    for (const category of categories || []) {
      categoryMap.set(normalizeArabic(category.name_ar), category.id);
      categoryMap.set(normalizeArabic(category.code), category.id);
    }
    const resolveCategoryId = (rawCategory: string): string | undefined => {
      const key = normalizeArabic(rawCategory);
      if (categoryMap.has(key)) return categoryMap.get(key);
      const partial = (categories || []).find(
        (c) => normalizeArabic(c.name_ar).includes(key) || key.includes(normalizeArabic(c.name_ar))
      );
      return partial?.id;
    };

    const unitMap = new Map<string, string>();
    for (const unit of units || []) {
      unitMap.set(normalizeArabic(unit.code), unit.id);
      unitMap.set(normalizeArabic(unit.name_ar), unit.id);
    }

    const warehouseMap = new Map<string, string>();
    for (const wh of warehouses || []) {
      warehouseMap.set(normalizeArabic(wh.name_ar), wh.id);
      warehouseMap.set(normalizeArabic(wh.code), wh.id);
    }

    const mappingErrors: string[] = [];
    const productsToUpsert: any[] = [];
    const openingEntries: Array<{ code: string; warehouseId: string; unitId: string; qty: number; nameAr: string }> = [];

    for (const row of dryRun.validRows) {
      const categoryId = resolveCategoryId(row.category);
      const unitId = unitMap.get(normalizeArabic(row.base_unit));
      let warehouseId: string | undefined;
      if (row.opening_qty > 0 && row.warehouse) {
        warehouseId = warehouseMap.get(normalizeArabic(row.warehouse));
        if (!warehouseId) {
          mappingErrors.push(`الصنف ${row.code}: المخزن «${row.warehouse}» غير موجود.`);
          continue;
        }
      }
      if (!categoryId || !unitId) {
        mappingErrors.push(
          `الصنف ${row.code}: ${!categoryId ? `التصنيف «${row.category}» غير موجود` : ""}${!categoryId && !unitId ? "، " : ""}${!unitId ? `وحدة القياس «${row.base_unit}» غير مسجلة بقاعدة البيانات` : ""}`
        );
        continue;
      }

      productsToUpsert.push({
        organization_id: profile.organization_id,
        category_id: categoryId,
        code: row.code,
        barcode: row.barcode || null,
        name_ar: row.name_ar,
        base_unit_id: unitId,
        current_sale_price: row.current_sale_price,
        wholesale_price: Number((row.current_sale_price * 0.985).toFixed(2)),
        super_wholesale_price: Number((row.current_sale_price * 0.97).toFixed(2)),
        vip_price: Number((row.current_sale_price * 0.96).toFixed(2)),
        replacement_cost: row.replacement_cost,
        min_reorder_qty: row.min_reorder_qty,
        steel_diameter_mm: row.steel_diameter_mm,
        bag_weight_kg: row.bag_weight_kg,
        default_warehouse_id: warehouseId || null,
        is_active: true,
      });

      if (row.opening_qty > 0 && warehouseId) {
        openingEntries.push({
          code: row.code,
          warehouseId,
          unitId,
          qty: row.opening_qty,
          nameAr: row.name_ar,
        });
      }
    }

    if (productsToUpsert.length === 0) {
      return {
        success: false,
        message: mappingErrors[0] || "لم يتم مطابقة أي صف مع التصنيفات والوحدات المسجلة.",
      };
    }

    const { data: inserted, error } = await supabase
      .from("products")
      .upsert(productsToUpsert, { onConflict: "organization_id,code" })
      .select("id, code");
    if (error) {
      return { success: false, message: toArabicActionError(error, "فشل حفظ الأصناف المستوردة.") };
    }

    const insertedCount = inserted?.length || 0;
    const productByCode = new Map((inserted || []).map((p: any) => [String(p.code).toUpperCase(), p.id]));
    let openingPostedCount = 0;

    for (const op of openingEntries) {
      const productId = productByCode.get(op.code.toUpperCase());
      if (!productId) continue;
      const { error: adjErr } = await supabase.rpc("rpc_adjust_stock_atomic", {
        p_organization_id: profile.organization_id,
        p_warehouse_id: op.warehouseId,
        p_product_id: productId,
        p_entered_unit_id: op.unitId,
        p_adjustment_type: "ADD",
        p_entered_quantity: op.qty,
        p_reason: `رصيد افتتاحي من استيراد Excel (${op.code})`,
      });
      if (!adjErr) openingPostedCount += 1;
      else mappingErrors.push(`الصنف ${op.code}: تم حفظ الصنف لكن تعذر ترحيل رصيده الافتتاحي.`);
    }

    await supabase.from("audit_logs").insert({
      organization_id: profile.organization_id,
      user_id: profile.id,
      action: "EXCEL_IMPORT_PRODUCTS",
      entity_name: "products",
      entity_id: profile.organization_id,
      new_values: {
        imported_count: insertedCount,
        opening_posted_count: openingPostedCount,
        skipped_count: dryRun.invalidCount + mappingErrors.length,
      },
    });

    revalidatePath("/products");
    revalidatePath("/inventory");
    revalidatePath("/sales/new");
    revalidatePath("/activity");

    return {
      success: true,
      importedCount: insertedCount,
      openingPostedCount,
      skippedCount: dryRun.invalidCount + mappingErrors.length,
      mappingErrors,
      message: `تم استيراد ${insertedCount} صنف بنجاح${openingPostedCount > 0 ? ` وترحيل ${openingPostedCount} رصيد افتتاحي` : ""}.`,
    };
  } catch (err) {
    return { success: false, message: toArabicActionError(err, "تعذر استيراد ملف الأصناف.") };
  }
}

export async function importOpeningStockAction(
  input: unknown[]
): Promise<ActionResult<{ postedCount: number; skippedCount: number; mappingErrors: string[] }>> {
  const parsed = ImportRowsSchema.safeParse(input);
  if (!parsed.success) {
    return { success: false, message: "لا توجد صفوف صالحة لاستيراد الأرصدة الافتتاحية." };
  }
  try {
    const { supabase, profile } = await getAuthenticatedProfile();
    if (!hasPermission(profile, "inventory_adjust")) {
      return { success: false, message: "ليس لديك صلاحية تسجيل الأرصدة الافتتاحية وتسويات المخزون." };
    }

    const dryRun = ExcelEngine.validateOpeningStockData(parsed.data);
    if (dryRun.validCount === 0) {
      return { success: false, message: "لا توجد صفوف صالحة في ملف الأرصدة الافتتاحية." };
    }

    const [{ data: products }, { data: warehouses }] = await Promise.all([
      supabase.from("products").select("id,code,barcode,base_unit_id,name_ar").eq("organization_id", profile.organization_id),
      supabase.from("warehouses").select("id,code,name_ar").eq("organization_id", profile.organization_id).eq("is_active", true),
    ]);

    const prodMap = new Map<string, any>();
    for (const p of products || []) {
      prodMap.set(normalizeArabic(p.code), p);
      if (p.barcode) prodMap.set(normalizeArabic(p.barcode), p);
      prodMap.set(normalizeArabic(p.name_ar), p);
    }
    const whMap = new Map<string, string>();
    for (const w of warehouses || []) {
      whMap.set(normalizeArabic(w.name_ar), w.id);
      whMap.set(normalizeArabic(w.code), w.id);
    }

    const mappingErrors: string[] = [];
    let postedCount = 0;

    for (const row of dryRun.validRows) {
      const prod = prodMap.get(normalizeArabic(row.code));
      const whId = whMap.get(normalizeArabic(row.warehouse));
      if (!prod) {
        mappingErrors.push(`الصنف «${row.code}» غير موجود بالنظام.`);
        continue;
      }
      if (!whId) {
        mappingErrors.push(`المخزن «${row.warehouse}» غير موجود.`);
        continue;
      }

      if (row.unit_cost !== null && row.unit_cost >= 0) {
        await supabase
          .from("products")
          .update({ replacement_cost: row.unit_cost, updated_at: new Date().toISOString() })
          .eq("id", prod.id)
          .eq("organization_id", profile.organization_id);
      }

      const { error } = await supabase.rpc("rpc_adjust_stock_atomic", {
        p_organization_id: profile.organization_id,
        p_warehouse_id: whId,
        p_product_id: prod.id,
        p_entered_unit_id: prod.base_unit_id,
        p_adjustment_type: "ADD",
        p_entered_quantity: row.opening_qty,
        p_reason: row.reason || "استيراد رصيد افتتاحي من Excel",
      });
      if (error) {
        mappingErrors.push(`الصنف ${row.code}: ${toArabicActionError(error, "تعذر ترحيل الرصيد.")}`);
      } else {
        postedCount += 1;
      }
    }

    await supabase.from("audit_logs").insert({
      organization_id: profile.organization_id,
      user_id: profile.id,
      action: "EXCEL_IMPORT_OPENING_STOCK",
      entity_name: "stock_movements",
      entity_id: profile.organization_id,
      new_values: { posted_count: postedCount, skipped_count: dryRun.invalidCount + mappingErrors.length },
    });

    revalidatePath("/inventory");
    revalidatePath("/products");
    revalidatePath("/reports");
    revalidatePath("/activity");

    if (postedCount === 0) {
      return { success: false, message: mappingErrors[0] || "لم يتم ترحيل أي رصيد افتتاحي." };
    }

    return {
      success: true,
      postedCount,
      skippedCount: dryRun.invalidCount + mappingErrors.length,
      mappingErrors,
      message: `تم ترحيل ${postedCount} رصيد افتتاحي إلى المخازن بنجاح.`,
    };
  } catch (err) {
    return { success: false, message: toArabicActionError(err, "تعذر استيراد الأرصدة الافتتاحية.") };
  }
}

export async function getProductsTemplateBase64(): Promise<string> {
  const buffer = await ExcelEngine.generateProductsTemplate();
  return buffer.toString("base64");
}

export async function getOpeningStockTemplateBase64(): Promise<string> {
  const buffer = await ExcelEngine.generateOpeningStockTemplate();
  return buffer.toString("base64");
}

export async function getCustomersTemplateBase64(): Promise<string> {
  const buffer = await ExcelEngine.generateCustomersTemplate();
  return buffer.toString("base64");
}
