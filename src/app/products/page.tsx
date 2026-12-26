"use client";

import React, { useEffect, useState } from "react";
import * as XLSX from "xlsx";
import { Package, PlusCircle, Search, Edit3, History, X, PowerOff, Percent, Trash2, RotateCcw, Sliders, Download } from "lucide-react";
import { AppShell } from "@/components/layout/app-shell";
import { Button } from "@/components/ui/button";
import { NumericInput } from "@/components/ui/numeric-input";
import { formatCurrency, formatDate, roundMoney } from "@/lib/utils";
import { createClient } from "@/lib/supabase/client";
import { useInstantQuery } from "@/lib/cache/use-instant-query";
import { deactivateProductAction, reactivateProductAction, deleteProductAction, getProductRelationsSummaryAction, updateProductPriceAction, createProductAction, updateProductTaxAction, saveProductSizeAction, deleteProductSizeAction, updateBrandBagWeightAction, updateProductSettingsAction } from "@/server/actions/products";
import { resolveEffectiveBagWeightKg } from "@/lib/weight-conversion";
import { useShell } from "@/components/layout/shell-context";
import { hasPermission } from "@/lib/auth/permissions";

interface ProductsPageData {
  products: any[];
  categories: any[];
  units: any[];
  brands: any[];
  sizes: any[];
  warehouses: any[];
  priceHistory: any[];
  sizeBalanceById: Record<string, number>;
  unallocatedByProductId: Record<string, number>;
  stockByProductWh: Record<string, Record<string, number>>;
  userNameById: Record<string, string>;
}

const createInitialNewProduct = (defaultCategoryId = "", defaultUnitId = "") => ({
  code: "",
  barcode: "",
  name_ar: "",
  category_id: defaultCategoryId,
  base_unit_id: defaultUnitId,
  steel_diameter_mm: "",
  bag_weight_kg: "",
  current_sale_price: 0,
  wholesale_price: 0,
  vip_price: 0,
  replacement_cost: 0,
  vat_exempt: false,
  vat_rate_override: "",
  min_reorder_qty: 0,
});

export default function ProductsPage() {
  const { organizationId, userAccess } = useShell();
  const canEditPrices = hasPermission(userAccess?.roleCode || "", userAccess?.permissions, "pricing_edit");
  const canAddProducts = hasPermission(userAccess?.roleCode || "", userAccess?.permissions, "pricing_add_product");
  const canDeactivateProducts = hasPermission(userAccess?.roleCode || "", userAccess?.permissions, "admin_system_settings");
  const [searchTerm, setSearchTerm] = useState("");
  const [statusFilter, setStatusFilter] = useState<"ACTIVE" | "INACTIVE" | "ALL">("ACTIVE");

  const { data, loading, refresh, mutate } = useInstantQuery<ProductsPageData>({
    key: `page:products:${organizationId}`,
    tables: ["products", "product_categories", "units", "brands", "product_sizes", "warehouses", "product_price_history", "product_unit_conversions", "stock_balances", "stock_movements"],
    initialData: { products: [], categories: [], units: [], brands: [], sizes: [], warehouses: [], priceHistory: [], sizeBalanceById: {}, unallocatedByProductId: {}, stockByProductWh: {}, userNameById: {} },
    fetcher: async () => {
      const supabase = createClient();
      const [{ data: prods }, { data: cats }, { data: u }, { data: brs }, { data: szs }, { data: whs }, { data: hist }, { data: balances }, { data: sizeMovs }, { data: profs }] = await Promise.all([
        supabase.from("products").select("*, category:product_categories(name_ar), unit:units(code,name_ar), brand:brands(id,name_ar,default_bag_weight_kg)").order("name_ar").limit(500),
        supabase.from("product_categories").select("*").order("name_ar"),
        supabase.from("units").select("*").order("name_ar"),
        supabase.from("brands").select("*").order("name_ar"),
        supabase.from("product_sizes").select("*").order("sort_order").order("size_label"),
        supabase.from("warehouses").select("id,name_ar,is_scrap_yard").eq("is_active", true).order("name_ar"),
        supabase.from("product_price_history").select("*, product:products(name_ar)").order("effective_at", { ascending: false }).limit(50),
        supabase.from("stock_balances").select("warehouse_id,product_id,balance"),
        supabase.from("stock_movements").select("warehouse_id,product_id,product_size_id,quantity").not("product_size_id", "is", null),
        supabase.from("profiles").select("id,full_name"),
      ]);
      const activeWhIds = new Set((whs || []).map((w: any) => w.id));
      const sizeBalanceById: Record<string, number> = {};
      const sizedByProdWh = new Map<string, number>();
      (sizeMovs || []).forEach((m: any) => {
        if (!m.product_size_id || !activeWhIds.has(m.warehouse_id)) return;
        const q = Number(m.quantity || 0);
        sizeBalanceById[m.product_size_id] = Number(((sizeBalanceById[m.product_size_id] || 0) + q).toFixed(3));
        const key = `${m.warehouse_id}::${m.product_id}`;
        sizedByProdWh.set(key, (sizedByProdWh.get(key) || 0) + q);
      });
      const unallocatedByProductId: Record<string, number> = {};
      const stockByProductWh: Record<string, Record<string, number>> = {};
      (balances || []).forEach((b: any) => {
        if (!activeWhIds.has(b.warehouse_id)) return;
        if (!stockByProductWh[b.product_id]) stockByProductWh[b.product_id] = {};
        stockByProductWh[b.product_id][b.warehouse_id] = Number(b.balance || 0);
        const sized = sizedByProdWh.get(`${b.warehouse_id}::${b.product_id}`) || 0;
        const diff = Number((Number(b.balance || 0) - sized).toFixed(3));
        if (diff !== 0) {
          unallocatedByProductId[b.product_id] = Number(((unallocatedByProductId[b.product_id] || 0) + diff).toFixed(3));
        }
      });
      const userNameById: Record<string, string> = {};
      (profs || []).forEach((pr: any) => {
        if (pr.id) userNameById[pr.id] = pr.full_name || "مستخدم";
      });
      return {
        products: prods || [],
        categories: cats || [],
        units: u || [],
        brands: brs || [],
        sizes: szs || [],
        warehouses: whs || [],
        priceHistory: hist || [],
        sizeBalanceById,
        unallocatedByProductId,
        stockByProductWh,
        userNameById,
      };
    },
  });

  const { products, categories, units, brands, sizes, warehouses, priceHistory, sizeBalanceById, unallocatedByProductId, stockByProductWh, userNameById } = data;

  const [priceModalProduct, setPriceModalProduct] = useState<any>(null);
  const [priceType, setPriceType] = useState<"SALE_PRICE" | "WHOLESALE_PRICE" | "VIP_PRICE" | "REPLACEMENT_COST">("SALE_PRICE");
  const [newPriceVal, setNewPriceVal] = useState(0);
  const [priceExpectedOld, setPriceExpectedOld] = useState<number>(0);
  const [priceExpectedUpdatedAt, setPriceExpectedUpdatedAt] = useState<string | undefined>(undefined);
  const [priceModalError, setPriceModalError] = useState("");
  const [priceModalBusy, setPriceModalBusy] = useState(false);
  const [priceReason, setPriceReason] = useState("تحديث أسعار السوق اليومي");
  const [historyModalProduct, setHistoryModalProduct] = useState<any>(null);
  const [pageBanner, setPageBanner] = useState<{ type: "success" | "error"; message: string } | null>(null);

  const [showAddProduct, setShowAddProduct] = useState(false);
  const [taxModalProduct, setTaxModalProduct] = useState<any>(null);
  const [taxForm, setTaxForm] = useState({ vat_exempt: false, vat_rate_override: "" });
  const [settingsModalProduct, setSettingsModalProduct] = useState<any>(null);
  const [settingsBrandId, setSettingsBrandId] = useState("");
  const [settingsBagWeight, setSettingsBagWeight] = useState("");
  const [settingsMinReorder, setSettingsMinReorder] = useState(0);
  const [settingsBarcode, setSettingsBarcode] = useState("");
  const [brandDefaultWeight, setBrandDefaultWeight] = useState("");
  const [newSizeLabel, setNewSizeLabel] = useState("");
  const [newSizeDiameter, setNewSizeDiameter] = useState("");
  const [newSizeBagWeight, setNewSizeBagWeight] = useState("");
  const [newSizeStock, setNewSizeStock] = useState(0);
  const [newSizeWarehouseId, setNewSizeWarehouseId] = useState("");
  const [editingSizeId, setEditingSizeId] = useState<string | null>(null);
  const [settingsBusy, setSettingsBusy] = useState(false);
  const [settingsError, setSettingsError] = useState("");
  const [settingsSuccess, setSettingsSuccess] = useState("");
  const [addProductError, setAddProductError] = useState("");
  const [addProductFieldErrors, setAddProductFieldErrors] = useState<{ name_ar?: string; current_sale_price?: string }>({});
  const [newProd, setNewProd] = useState(() => createInitialNewProduct());

  const defaultUnitForCategory = (categoryId: string) => {
    const catName = String(categories.find((c) => c.id === categoryId)?.name_ar || "");
    if (catName.includes("حديد")) return units.find((u) => u.code === "TON")?.id || units[0]?.id || "";
    if (catName.includes("أسمنت") || catName.includes("جبس")) return units.find((u) => u.code === "BAG")?.id || units[0]?.id || "";
    if (catName.includes("رمل") || catName.includes("زلط") || catName.includes("سن")) return units.find((u) => u.code === "M3")?.id || units[0]?.id || "";
    if (catName.includes("طوب")) return units.find((u) => u.code === "THOUSAND_BRICKS" || String(u.name_ar).includes("طوب"))?.id || units[0]?.id || "";
    return units.find((u) => u.code === "BAG")?.id || units[0]?.id || "";
  };

  useEffect(() => {
    if (categories?.[0] || units?.[0]) {
      setNewProd((prev) => {
        const nextCatId = prev.category_id || categories?.[0]?.id || "";
        const nextUnitId = prev.base_unit_id || defaultUnitForCategory(nextCatId);
        return {
          ...prev,
          category_id: nextCatId,
          base_unit_id: nextUnitId,
        };
      });
    }
  }, [categories, units]);

  const normalizeArabicSearch = (value: string) => value
    .toLowerCase()
    .replace(/[أإآ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ة/g, "ه")
    .replace(/\s+/g, " ")
    .trim();

  const inactiveCount = products.filter((p) => p.is_active === false).length;
  const filtered = products.filter((p) => {
    const matchesStatus = statusFilter === "ALL"
      || (statusFilter === "ACTIVE" && p.is_active !== false)
      || (statusFilter === "INACTIVE" && p.is_active === false);
    const normalizedSearch = normalizeArabicSearch(searchTerm);
    const matchesSearch = !normalizedSearch
      || normalizeArabicSearch(p.name_ar || "").includes(normalizedSearch)
      || normalizeArabicSearch(p.code || "").includes(normalizedSearch);
    return matchesStatus && matchesSearch;
  });

  return (
    <AppShell title="دليل الأصناف وشرائح الأسعار" breadcrumb="المنتجات والتسعير">
      <div className="space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h1 className="text-xl md:text-2xl font-extrabold flex items-center gap-2">
              <Package className="w-6 h-6 text-brand" />
              <span>دليل الأصناف وشرائح التسعير (قطاعي / جملة / VIP)</span>
            </h1>
            <p className="text-xs text-muted mt-1">تحديث الأسعار اليومية وسجل تغييرات الأسعار مع مواصفات الحديد والأسمنت</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="outline"
              disabled={loading || filtered.length === 0}
              onClick={() => {
                const exportRows = filtered.map((p) => {
                  const row: Record<string, any> = {
                    "كود الصنف": p.code,
                    "اسم الصنف": p.name_ar,
                    "التصنيف": p.category?.name_ar || "-",
                    "الوحدة": p.unit?.name_ar || "-",
                    "سعر القطاعي": Number(p.current_sale_price || 0),
                    "سعر الجملة": Number(p.wholesale_price || p.current_sale_price || 0),
                    "سعر VIP": Number(p.vip_price || p.current_sale_price || 0),
                    "تكلفة التوريد": Number(p.replacement_cost || 0),
                  };
                  warehouses.forEach((w) => {
                    row[`رصيد ${w.name_ar}`] = Number(stockByProductWh[p.id]?.[w.id] || 0);
                  });
                  row["الحالة"] = p.is_active === false ? "موقوف" : "نشط";
                  return row;
                });
                const wb = XLSX.utils.book_new();
                const ws = XLSX.utils.json_to_sheet(exportRows);
                XLSX.utils.book_append_sheet(wb, ws, "دليل الأصناف");
                XLSX.writeFile(wb, `دليل_الأصناف_${new Date().toISOString().slice(0, 10)}.xlsx`);
                setPageBanner({ type: "success", message: `تم تصدير ${exportRows.length} صنف إلى ملف Excel بنجاح.` });
              }}
            >
              <Download className="w-4 h-4" />
              <span>تصدير Excel</span>
            </Button>
            {canAddProducts && <Button disabled={!organizationId} onClick={() => {
              const defaultCat = categories?.[0]?.id || "";
              setAddProductError("");
              setAddProductFieldErrors({});
              setNewProd(createInitialNewProduct(defaultCat, defaultUnitForCategory(defaultCat)));
              setShowAddProduct(true);
            }}>
              <PlusCircle className="w-4 h-4" />
              <span>إضافة صنف جديد</span>
            </Button>}
          </div>
        </div>

        {pageBanner && (
          <div role={pageBanner.type === "error" ? "alert" : "status"} className={`rounded-lg border px-4 py-3 text-xs font-bold flex items-center justify-between ${pageBanner.type === "error" ? "border-rose-200 bg-rose-50 text-rose-800" : "border-emerald-200 bg-emerald-50 text-emerald-800"}`}>
            <span>{pageBanner.message}</span>
            <button type="button" onClick={() => setPageBanner(null)} aria-label="إغلاق"><X className="w-4 h-4" /></button>
          </div>
        )}

        <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
          <div className="relative max-w-md flex-1">
            <Search className="w-4 h-4 text-muted absolute right-3 top-2.5" />
            <input
              type="text"
              placeholder="بحث باسم الصنف أو الكود..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="w-full h-9 pr-9 pl-3 bg-surface border border-border rounded-element text-xs"
            />
          </div>
          <div className="flex min-h-8 flex-wrap items-center gap-1.5" aria-label="حالة الصنف">
            {([["ACTIVE", "نشط"], ["INACTIVE", "موقوف"], ["ALL", "الكل"]] as const).map(([value, label]) => (
              <button
                key={value}
                type="button"
                onClick={() => setStatusFilter(value)}
                className={`h-8 rounded-lg border px-3 text-xs font-bold ${statusFilter === value ? "border-brand bg-brand text-white" : "border-border bg-surface text-muted"}`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
        {inactiveCount > 0 && statusFilter === "ACTIVE" && (
          <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-bold text-amber-800">
            توجد {inactiveCount} أصناف موقوفة مخفية. اختر «موقوف» أو «الكل» لإظهارها وإعادة تفعيلها.
          </p>
        )}

        <div className="space-y-3 md:hidden" aria-label="قائمة الأصناف على الهاتف">
          {loading ? (
            <div className="rounded-card border border-border bg-surface p-6 text-center text-xs text-muted">جاري التحميل...</div>
          ) : filtered.length === 0 ? (
            <div className="rounded-card border border-border bg-surface p-8 text-center text-xs font-bold text-muted">لا توجد أصناف مطابقة للبحث أو التصفية.</div>
          ) : filtered.map((p) => (
            <article key={p.id} className="rounded-card border border-border bg-surface p-4 shadow-card">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <h2 className="font-bold text-foreground">{p.name_ar}</h2>
                  <p className="mt-1 text-[11px] text-muted">{p.code} · {p.category?.name_ar || "-"}</p>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  {canEditPrices && <Button size="sm" variant="soft" className="h-8 w-8 px-0" title={`تحديث سعر ${p.name_ar}`} aria-label={`تحديث سعر ${p.name_ar}`} onClick={() => { setPriceModalProduct(p); setPriceType("SALE_PRICE"); setNewPriceVal(roundMoney(p.current_sale_price)); setPriceExpectedOld(roundMoney(p.current_sale_price)); setPriceExpectedUpdatedAt(p.updated_at); setPriceModalError(""); }}><Edit3 className="h-4 w-4" /></Button>}
                  <Button size="sm" variant="outline" className="h-8 w-8 px-0" title={`سجل أسعار ${p.name_ar}`} aria-label={`سجل أسعار ${p.name_ar}`} onClick={() => setHistoryModalProduct(p)}><History className="h-4 w-4" /></Button>
                  {canEditPrices && <Button size="sm" variant="outline" className="h-8 w-8 px-0" title={`ضريبة ${p.name_ar}`} aria-label={`ضريبة ${p.name_ar}`} onClick={() => { setTaxModalProduct(p); setTaxForm({ vat_exempt: Boolean(p.vat_exempt), vat_rate_override: p.vat_rate_override == null ? "" : String(p.vat_rate_override) }); }}><Percent className="h-4 w-4" /></Button>}
                  {canDeactivateProducts && p.is_active !== false && <Button size="sm" variant="destructive" className="h-8 w-8 px-0" title={`إيقاف ${p.name_ar}`} aria-label={`إيقاف ${p.name_ar}`} onClick={async () => { if (!confirm(`إيقاف الصنف ${p.name_ar}؟ ستبقى الفواتير والحركات السابقة محفوظة.`)) return; try { const result = await deactivateProductAction(p.id); await refresh(true); alert(result.message || "تم إيقاف الصنف بنجاح مع الاحتفاظ بسجله التاريخي."); } catch (error) { alert(error instanceof Error ? error.message : "تعذر إيقاف الصنف."); } }}><PowerOff className="h-4 w-4" /></Button>}
                  {canDeactivateProducts && p.is_active === false && <Button size="sm" variant="soft" className="h-8 w-8 px-0 text-emerald-700" title={`تفعيل ${p.name_ar}`} aria-label={`تفعيل ${p.name_ar}`} onClick={async () => { if (!confirm(`تفعيل الصنف ${p.name_ar}؟`)) return; try { const result = await reactivateProductAction(p.id); await refresh(true); alert(result.message || "تم تفعيل الصنف بنجاح."); } catch (error) { alert(error instanceof Error ? error.message : "تعذر تفعيل الصنف."); } }}><RotateCcw className="h-4 w-4" /></Button>}
                  {canDeactivateProducts && <Button size="sm" variant="destructive" className="h-8 w-8 px-0" title={`حذف ${p.name_ar}`} aria-label={`حذف ${p.name_ar}`} onClick={async () => {
                    const rel = await getProductRelationsSummaryAction(p.id);
                    if (rel.success && rel.reasons.length > 0) {
                      const msg = `لا يمكن حذف الصنف «${p.name_ar}» لارتباطه بـ:\n• ${rel.reasons.join("\n• ")}\nيمكنك إيقاف الصنف بدلاً من الحذف.`;
                      setPageBanner({ type: "error", message: msg });
                      alert(msg);
                      return;
                    }
                    if (!confirm(`هل أنت متأكد من حذف الصنف «${p.name_ar}» نهائياً؟ لا توجد له أرصدة أو حركات مرتبطة.`)) return;
                    const res = await deleteProductAction(p.id);
                    await refresh(true);
                    const outMsg = res.success ? (res.message || "تم حذف الصنف بنجاح.") : res.message;
                    setPageBanner({ type: res.success ? "success" : "error", message: outMsg });
                    alert(outMsg);
                  }}><Trash2 className="h-4 w-4" /></Button>}
                </div>
              </div>
              <dl className="mt-3 grid grid-cols-2 gap-2 text-xs">
                <div><dt className="text-[10px] text-muted">الوحدة</dt><dd className="font-bold">{p.unit?.name_ar || "-"}</dd></div>
                <div><dt className="text-[10px] text-muted">القطاعي</dt><dd className="font-black text-brand">{formatCurrency(Number(p.current_sale_price))}</dd></div>
                <div><dt className="text-[10px] text-muted">المقاول</dt><dd className="font-bold">{formatCurrency(Number(p.wholesale_price || p.current_sale_price))}</dd></div>
                <div><dt className="text-[10px] text-muted">VIP</dt><dd className="font-bold text-blue-700">{formatCurrency(Number(p.vip_price || p.current_sale_price))}</dd></div>
              </dl>
            </article>
          ))}
        </div>
        <div role="region" aria-label="قائمة الأصناف" tabIndex={0} className="hidden bg-surface border border-border rounded-card overflow-x-auto shadow-card focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand md:block">
          <table className="w-full min-w-[820px] text-right text-xs">
            <thead className="bg-[#f8fafc] border-b text-muted">
              <tr>
                <th className="p-3.5 font-extrabold">الصنف والكود</th>
                <th className="p-3.5 font-extrabold">التصنيف والوحدة</th>
                <th className="p-3.5 font-extrabold text-center">سعر القطاعي</th>
                <th className="p-3.5 font-extrabold text-center">سعر المقاول (جملة)</th>
                <th className="p-3.5 font-extrabold text-center">سعر VIP</th>
                <th className="p-3.5 font-extrabold text-center">سعر التوريد الحالي</th>
                <th className="w-36 min-w-36 p-2 text-center font-extrabold">إجراءات</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/70">
              {loading ? (
                <tr><td colSpan={7} className="p-8 text-center text-muted">جاري التحميل...</td></tr>
              ) : filtered.length === 0 ? (
                <tr><td colSpan={7} className="p-8 text-center font-bold text-muted">لا توجد أصناف مطابقة للبحث أو التصفية.</td></tr>
              ) : filtered.map((p) => {
                const pSizes = sizes.filter((s) => s.product_id === p.id && s.is_active !== false);
                return (
                <tr key={p.id} className="hover:bg-[#fafbfd]">
                  <td className="p-3.5 font-bold">
                    {p.name_ar}
                    <span className="block text-[10px] text-muted">
                      {p.code}
                      {p.barcode ? ` | باركود: ${p.barcode}` : ""}
                      {p.steel_diameter_mm ? ` | قطر ${p.steel_diameter_mm} مم` : ""}
                      {Number(p.min_reorder_qty || 0) > 0 ? ` | حد الطلب: ${p.min_reorder_qty}` : ""}
                    </span>
                    {pSizes.length > 0 && (
                      <div className="mt-1 flex flex-wrap gap-1">
                        {pSizes.map((sz) => (
                          <span key={sz.id} className="rounded bg-blue-50 px-1.5 py-0.5 text-[10px] font-bold text-blue-800 border border-blue-200">
                            {sz.size_label}: {Number((sizeBalanceById[sz.id] ?? 0).toFixed(3))}
                          </span>
                        ))}
                        {Number(unallocatedByProductId[p.id] || 0) !== 0 && (
                          <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-bold text-slate-700 border border-slate-200">
                            بدون مقاس: {Number(unallocatedByProductId[p.id]).toFixed(3)}
                          </span>
                        )}
                      </div>
                    )}
                  </td>
                  <td className="p-3.5 text-muted">
                    {p.category?.name_ar || "-"}{p.unit?.name_ar ? ` (${p.unit.name_ar})` : ""}
                    <span className="block text-[10px]">{p.vat_exempt ? "معفى من الضريبة" : p.vat_rate_override != null ? `ضريبة الصنف ${p.vat_rate_override}%` : "معدل ضريبة الشركة"}</span>
                  </td>
                  <td className="p-3.5 text-center font-black text-brand">{formatCurrency(Number(p.current_sale_price))}</td>
                  <td className="p-3.5 text-center font-bold">{formatCurrency(Number(p.wholesale_price || p.current_sale_price))}</td>
                  <td className="p-3.5 text-center font-bold text-blue-700">{formatCurrency(Number(p.vip_price || p.current_sale_price))}</td>
                  <td className="p-3.5 text-center text-muted">{formatCurrency(Number(p.replacement_cost))}</td>
                  <td className="w-36 min-w-36 p-2 text-center">
                    <div className="flex flex-wrap items-center justify-center gap-1">
                    {canEditPrices && <Button
                      size="sm"
                      variant="soft"
                      className="h-6 w-6 min-w-6 shrink-0 rounded-none px-0 py-0"
                      title={`تحديث سعر ${p.name_ar}`}
                      aria-label={`تحديث سعر ${p.name_ar}`}
                      onClick={() => {
                        setPriceModalProduct(p);
                        setPriceType("SALE_PRICE");
                        setNewPriceVal(roundMoney(p.current_sale_price));
                        setPriceExpectedOld(roundMoney(p.current_sale_price));
                        setPriceExpectedUpdatedAt(p.updated_at);
                        setPriceModalError("");
                      }}
                    >
                      <Edit3 className="w-3.5 h-3.5" aria-hidden="true" />
                    </Button>}
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-6 w-6 min-w-6 shrink-0 rounded-none px-0 py-0"
                      title={`سجل أسعار ${p.name_ar}`}
                      aria-label={`سجل أسعار ${p.name_ar}`}
                      onClick={() => setHistoryModalProduct(p)}
                    >
                      <History className="w-3.5 h-3.5" aria-hidden="true" />
                    </Button>
                    {canEditPrices && <Button
                      size="sm"
                      variant="outline"
                      className="h-6 w-6 min-w-6 shrink-0 rounded-none px-0 py-0"
                      title={`إعدادات ومقاسات ${p.name_ar}`}
                      aria-label={`إعدادات ومقاسات ${p.name_ar}`}
                      onClick={() => {
                        setSettingsModalProduct(p);
                        setSettingsBrandId(p.brand_id || "");
                        setSettingsBagWeight(p.bag_weight_kg != null ? String(p.bag_weight_kg) : "");
                        setSettingsMinReorder(Number(p.min_reorder_qty || 0));
                        setSettingsBarcode(p.barcode || "");
                        setBrandDefaultWeight(p.brand?.default_bag_weight_kg != null ? String(p.brand.default_bag_weight_kg) : "");
                        setEditingSizeId(null);
                        setNewSizeLabel("");
                        setNewSizeDiameter("");
                        setNewSizeBagWeight("");
                        setNewSizeStock(0);
                        setNewSizeWarehouseId(warehouses.find((w) => !w.is_scrap_yard)?.id || warehouses[0]?.id || "");
                        setSettingsError("");
                        setSettingsSuccess("");
                      }}
                    >
                      <Sliders className="w-3.5 h-3.5" aria-hidden="true" />
                    </Button>}
                    {canEditPrices && <Button
                      size="sm"
                      variant="outline"
                      className="h-6 w-6 min-w-6 shrink-0 rounded-none px-0 py-0"
                      title={`إعدادات ضريبة ${p.name_ar}`}
                      aria-label={`إعدادات ضريبة ${p.name_ar}`}
                      onClick={() => {
                        setTaxModalProduct(p);
                        setTaxForm({
                          vat_exempt: Boolean(p.vat_exempt),
                          vat_rate_override: p.vat_rate_override == null ? "" : String(p.vat_rate_override),
                        });
                      }}
                    >
                      <Percent className="w-3.5 h-3.5" aria-hidden="true" />
                    </Button>}
                    {canDeactivateProducts && p.is_active !== false && (
                      <Button
                        size="sm"
                        variant="destructive"
                        className="h-6 w-6 min-w-6 shrink-0 rounded-none px-0 py-0"
                        title={`إيقاف ${p.name_ar}`}
                        aria-label={`إيقاف ${p.name_ar}`}
                        onClick={async () => {
                          if (!confirm(`إيقاف الصنف ${p.name_ar}؟ ستبقى الفواتير والحركات السابقة محفوظة.`)) return;
                          try {
                            await deactivateProductAction(p.id);
                            await refresh(true);
                            alert("تم إيقاف الصنف بنجاح مع الاحتفاظ بسجله التاريخي.");
                          } catch (error) {
                            alert(error instanceof Error ? error.message : "تعذر إيقاف الصنف.");
                          }
                        }}
                      >
                        <PowerOff className="w-3.5 h-3.5" aria-hidden="true" />
                      </Button>
                    )}
                    {canDeactivateProducts && p.is_active === false && (
                      <Button
                        size="sm"
                        variant="soft"
                        className="h-6 w-6 min-w-6 shrink-0 rounded-none px-0 py-0 text-emerald-700"
                        title={`تفعيل ${p.name_ar}`}
                        aria-label={`تفعيل ${p.name_ar}`}
                        onClick={async () => {
                          if (!confirm(`تفعيل الصنف ${p.name_ar}؟`)) return;
                          try {
                            await reactivateProductAction(p.id);
                            await refresh(true);
                            alert("تم تفعيل الصنف بنجاح.");
                          } catch (error) {
                            alert(error instanceof Error ? error.message : "تعذر تفعيل الصنف.");
                          }
                        }}
                      >
                        <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                      </Button>
                    )}
                    {canDeactivateProducts && (
                      <Button
                        size="sm"
                        variant="destructive"
                        className="h-6 w-6 min-w-6 shrink-0 rounded-none px-0 py-0"
                        title={`حذف ${p.name_ar}`}
                        aria-label={`حذف ${p.name_ar}`}
                        onClick={async () => {
                          const rel = await getProductRelationsSummaryAction(p.id);
                          if (rel.success && rel.reasons.length > 0) {
                            const msg = `لا يمكن حذف الصنف «${p.name_ar}» لارتباطه بـ:\n• ${rel.reasons.join("\n• ")}\nيمكنك إيقاف الصنف بدلاً من الحذف.`;
                            setPageBanner({ type: "error", message: msg });
                            alert(msg);
                            return;
                          }
                          if (!confirm(`هل أنت متأكد من حذف الصنف «${p.name_ar}» نهائياً؟ لا توجد له أرصدة أو حركات مرتبطة.`)) return;
                          const res = await deleteProductAction(p.id);
                          await refresh(true);
                          const outMsg = res.success ? (res.message || "تم حذف الصنف بنجاح.") : res.message;
                          setPageBanner({ type: res.success ? "success" : "error", message: outMsg });
                          alert(outMsg);
                        }}
                      >
                        <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                      </Button>
                    )}
                    </div>
                  </td>
                </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {/* Price History Log */}
        <div className="bg-surface border border-border rounded-card p-5 space-y-3">
          <h3 className="text-sm font-extrabold flex items-center gap-2">
            <History className="w-4 h-4 text-brand" />
            <span>سجل تغييرات الأسعار التاريخية</span>
          </h3>
          <div className="space-y-1.5 text-xs">
            {priceHistory.length === 0 ? (
              <p className="text-muted">لم يتم تعديل أسعار بعد.</p>
            ) : priceHistory.map((h) => (
              <div key={h.id} className="flex flex-wrap justify-between p-2.5 bg-gray-50 rounded-lg border">
                <span className="font-bold">{h.product?.name_ar} ({h.price_type})</span>
                <span>من <strong>{formatCurrency(Number(h.old_price))}</strong> إلى <strong className="text-brand">{formatCurrency(Number(h.new_price))}</strong> — {h.reason} <span className="text-muted">({userNameById[h.changed_by] || "مستخدم"})</span></span>
                <span className="text-muted">{formatDate(h.effective_at)}</span>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Per-Product Price History Modal */}
      {historyModalProduct && (() => {
        const prodHist = priceHistory.filter((h) => h.product_id === historyModalProduct.id);
        const typeLabel = (t: string) =>
          t === "SALE_PRICE" ? "سعر قطاعي"
          : t === "WHOLESALE_PRICE" ? "سعر جملة"
          : t === "VIP_PRICE" ? "سعر VIP"
          : t === "REPLACEMENT_COST" ? "تكلفة التوريد"
          : t;
        return (
          <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
            <div className="bg-white rounded-2xl p-6 max-w-2xl w-full max-h-[85vh] overflow-y-auto space-y-4 text-xs shadow-2xl">
              <div className="flex justify-between items-center border-b pb-3">
                <div>
                  <h3 className="font-extrabold text-base">سجل تغييرات الأسعار — {historyModalProduct.name_ar}</h3>
                  <p className="text-[11px] text-muted mt-0.5">القيمة القديمة والجديدة والمستخدم والتوقيت والسبب</p>
                </div>
                <button type="button" aria-label="إغلاق" onClick={() => setHistoryModalProduct(null)}><X className="w-5 h-5" /></button>
              </div>
              {prodHist.length === 0 ? (
                <p className="py-8 text-center font-bold text-muted">لا توجد تغييرات أسعار مسجلة لهذا الصنف حتى الآن.</p>
              ) : (
                <div className="overflow-x-auto rounded-lg border">
                  <table className="w-full text-right text-xs">
                    <thead className="bg-gray-50 border-b text-muted">
                      <tr>
                        <th className="p-2.5">النوع</th>
                        <th className="p-2.5">من</th>
                        <th className="p-2.5">إلى</th>
                        <th className="p-2.5">المستخدم</th>
                        <th className="p-2.5">التوقيت</th>
                        <th className="p-2.5">السبب</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y">
                      {prodHist.map((h) => (
                        <tr key={h.id}>
                          <td className="p-2.5 font-bold">{typeLabel(h.price_type)}</td>
                          <td className="p-2.5 font-mono">{formatCurrency(Number(h.old_price || 0))}</td>
                          <td className="p-2.5 font-mono font-bold text-brand">{formatCurrency(Number(h.new_price || 0))}</td>
                          <td className="p-2.5">{userNameById[h.changed_by] || "مستخدم"}</td>
                          <td className="p-2.5 font-mono text-[11px]">{formatDate(h.effective_at)}</td>
                          <td className="p-2.5">{h.reason || "-"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              <div className="flex justify-end pt-2 border-t">
                <Button type="button" variant="outline" onClick={() => setHistoryModalProduct(null)}>إغلاق</Button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Update Price Modal */}
      {priceModalProduct && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const targetProduct = priceModalProduct;
              setPriceModalBusy(true);
              setPriceModalError("");
              try {
                const res = await updateProductPriceAction({
                  productId: targetProduct.id,
                  priceType,
                  newPrice: newPriceVal,
                  reason: priceReason,
                  expectedOldPrice: priceExpectedOld,
                  expectedUpdatedAt: priceExpectedUpdatedAt,
                });
                if (!res.success) {
                  setPriceModalError(res.message);
                  return;
                }
                setPriceModalProduct(null);
                const okMsg = res.message || `تم تحديث سعر «${targetProduct.name_ar}» بنجاح.`;
                setPageBanner({ type: "success", message: okMsg });
                alert(okMsg);
                await refresh(true);
              } catch (err) {
                setPriceModalError(err instanceof Error ? err.message : "تعذر تحديث السعر");
              } finally {
                setPriceModalBusy(false);
              }
            }}
            className="bg-white rounded-2xl p-6 max-w-md w-full space-y-3 text-xs"
          >
            <div className="flex justify-between items-center border-b pb-2">
              <h3 className="font-extrabold text-base">تحديث سعر: {priceModalProduct.name_ar}</h3>
              <button type="button" onClick={() => setPriceModalProduct(null)}><X className="w-5 h-5" /></button>
            </div>
            {priceModalError && <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 font-bold text-rose-800">{priceModalError}</p>}
            <div>
              <label className="block font-bold mb-1">الشريحة</label>
              <select
                value={priceType}
                onChange={(e) => {
                  const nextType = e.target.value as typeof priceType;
                  setPriceType(nextType);
                  const fieldMap: Record<typeof nextType, string> = {
                    SALE_PRICE: "current_sale_price",
                    WHOLESALE_PRICE: "wholesale_price",
                    VIP_PRICE: "vip_price",
                    REPLACEMENT_COST: "replacement_cost",
                  };
                  const loadedVal = roundMoney(priceModalProduct[fieldMap[nextType]] || 0);
                  setNewPriceVal(loadedVal);
                  setPriceExpectedOld(loadedVal);
                }}
                className="w-full h-9 px-2 border rounded-lg font-bold"
              >
                <option value="SALE_PRICE">سعر البيع القطاعي</option>
                <option value="WHOLESALE_PRICE">سعر الجملة / المقاول</option>
                <option value="VIP_PRICE">سعر كبار العملاء VIP</option>
                <option value="REPLACEMENT_COST">تكلفة التوريد الحالية</option>
              </select>
            </div>
            <div>
              <label className="block font-bold mb-1">السعر الجديد</label>
              <NumericInput step="0.5" required value={roundMoney(newPriceVal)} onChange={(e) => setNewPriceVal(roundMoney(e.target.value))} className="w-full h-10 px-3 border rounded-lg font-black" />
            </div>
            <div>
              <label className="block font-bold mb-1">السبب *</label>
              <input required value={priceReason} onChange={(e) => setPriceReason(e.target.value)} className="w-full h-9 px-3 border rounded-lg" />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="outline" onClick={() => setPriceModalProduct(null)}>إلغاء</Button>
              <Button type="submit" disabled={priceModalBusy}>{priceModalBusy ? "جارٍ الحفظ..." : "حفظ السعر"}</Button>
            </div>
          </form>
        </div>
      )}

      {taxModalProduct && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <form
            onSubmit={async (event) => {
              event.preventDefault();
              try {
                await updateProductTaxAction({
                  productId: taxModalProduct.id,
                  vat_exempt: taxForm.vat_exempt,
                  vat_rate_override: taxForm.vat_rate_override === "" ? null : Number(taxForm.vat_rate_override),
                });
                setTaxModalProduct(null);
                await refresh(true);
                alert("تم حفظ إعدادات ضريبة الصنف بنجاح.");
              } catch (error) {
                alert(error instanceof Error ? error.message : "تعذر حفظ إعدادات ضريبة الصنف.");
              }
            }}
            className="bg-white rounded-xl p-6 max-w-md w-full space-y-4"
          >
            <div className="flex items-center justify-between border-b pb-3">
              <h3 className="font-extrabold">ضريبة {taxModalProduct.name_ar}</h3>
              <button type="button" onClick={() => setTaxModalProduct(null)} aria-label="إغلاق"><X className="w-5 h-5" /></button>
            </div>
            <label className="flex items-center gap-2 text-sm font-bold">
              <input type="checkbox" checked={taxForm.vat_exempt} onChange={(event) => setTaxForm({ ...taxForm, vat_exempt: event.target.checked })} />
              <span>الصنف معفى من الضريبة</span>
            </label>
            <label className="block text-xs font-bold">معدل خاص للصنف (%)
              <NumericInput min="0" max="100" step="0.01" value={taxForm.vat_rate_override} onChange={(event) => setTaxForm({ ...taxForm, vat_rate_override: event.target.value })} className="mt-1 w-full h-10 px-3 border rounded-lg" disabled={taxForm.vat_exempt} />
              <span className="mt-1 block font-normal text-muted">اتركه فارغًا لاستخدام معدل الشركة الساري بتاريخ الفاتورة.</span>
            </label>
            <div className="flex justify-end gap-2 border-t pt-3">
              <Button type="button" variant="outline" onClick={() => setTaxModalProduct(null)}>إلغاء</Button>
              <Button type="submit">حفظ الضريبة</Button>
            </div>
          </form>
        </div>
      )}

      {/* Add Product Modal */}
      {settingsModalProduct && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl p-6 max-w-2xl w-full space-y-4 text-xs max-h-[90vh] overflow-y-auto shadow-2xl">
            <div className="flex justify-between items-center border-b pb-3">
              <div>
                <h3 className="font-extrabold text-base">إعدادات الصنف والمقاسات ووزن الشيكارة — {settingsModalProduct.name_ar}</h3>
                <p className="text-[11px] text-muted mt-0.5">إدارة مقاسات الصنف وأوزان الشكاير على مستوى الشركة أو لكل مقاس</p>
              </div>
              <button type="button" onClick={() => setSettingsModalProduct(null)}><X className="w-5 h-5" /></button>
            </div>

            {settingsError && <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 font-bold text-rose-800">{settingsError}</p>}
            {settingsSuccess && <p role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 font-bold text-emerald-800">{settingsSuccess}</p>}

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 bg-gray-50 p-3 rounded-xl border">
              <div>
                <label className="block font-bold mb-1">الشركة / المصنع</label>
                <select
                  value={settingsBrandId}
                  onChange={(e) => {
                    const bId = e.target.value;
                    setSettingsBrandId(bId);
                    const brand = brands.find((b) => b.id === bId);
                    setBrandDefaultWeight(brand?.default_bag_weight_kg != null ? String(brand.default_bag_weight_kg) : "");
                  }}
                  className="w-full h-9 px-2 bg-white border rounded-lg font-bold"
                >
                  <option value="">بدون شركة محددة</option>
                  {brands.map((b) => <option key={b.id} value={b.id}>{b.name_ar}</option>)}
                </select>
              </div>
              <div>
                <label className="block font-bold mb-1">الباركود (Barcode)</label>
                <input
                  value={settingsBarcode}
                  onChange={(e) => setSettingsBarcode(e.target.value)}
                  placeholder="امسح أو أدخل الباركود..."
                  className="w-full h-9 px-2 bg-white border rounded-lg font-mono font-bold"
                />
              </div>
              <div>
                <label className="block font-bold mb-1">حد إعادة الطلب (الحد الأدنى للمخزون)</label>
                <NumericInput
                  min="0"
                  step="0.001"
                  value={settingsMinReorder}
                  onChange={(e) => setSettingsMinReorder(Math.max(0, Number(e.target.value)))}
                  className="w-full h-9 px-2 bg-white border rounded-lg font-bold"
                />
              </div>
              <div>
                <label className="block font-bold mb-1">وزن الشيكارة الافتراضي للشركة (كجم)</label>
                <div className="flex gap-1.5">
                  <NumericInput
                    step="0.1"
                    min="0"
                    placeholder="مثال: 50"
                    value={brandDefaultWeight}
                    onChange={(e) => setBrandDefaultWeight(e.target.value)}
                    className="w-full h-9 px-2 bg-white border rounded-lg font-bold"
                    disabled={!settingsBrandId}
                  />
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={!settingsBrandId || settingsBusy}
                    onClick={async () => {
                      setSettingsBusy(true);
                      setSettingsError("");
                      setSettingsSuccess("");
                      const res = await updateBrandBagWeightAction({
                        brand_id: settingsBrandId,
                        default_bag_weight_kg: brandDefaultWeight ? Number(brandDefaultWeight) : null,
                      });
                      setSettingsBusy(false);
                      if (!res.success) { setSettingsError(res.message); return; }
                      setSettingsSuccess("تم حفظ وزن الشيكارة للشركة بنجاح.");
                      await refresh(true);
                    }}
                  >
                    حفظ للشركة
                  </Button>
                </div>
              </div>
              <div className="md:col-span-2">
                <label className="block font-bold mb-1">وزن الشيكارة لهذا الصنف (كجم — للأسمنت والشكائر)</label>
                <div className="flex gap-1.5">
                  <NumericInput
                    step="0.1"
                    min="0"
                    placeholder="يرث من الشركة"
                    value={settingsBagWeight}
                    onChange={(e) => setSettingsBagWeight(e.target.value)}
                    className="w-full h-9 px-2 bg-white border rounded-lg font-bold"
                  />
                  <Button
                    type="button"
                    size="sm"
                    disabled={settingsBusy}
                    onClick={async () => {
                      setSettingsBusy(true);
                      setSettingsError("");
                      setSettingsSuccess("");
                      const res = await updateProductSettingsAction({
                        product_id: settingsModalProduct.id,
                        brand_id: settingsBrandId || null,
                        bag_weight_kg: settingsBagWeight ? Number(settingsBagWeight) : null,
                        min_reorder_qty: settingsMinReorder,
                        barcode: settingsBarcode.trim() || null,
                      });
                      setSettingsBusy(false);
                      if (!res.success) { setSettingsError(res.message); return; }
                      setSettingsSuccess(res.message || "تم حفظ إعدادات الصنف بنجاح.");
                      await refresh(true);
                    }}
                  >
                    حفظ إعدادات الصنف
                  </Button>
                </div>
              </div>
            </div>

            <div className="space-y-2 border rounded-xl p-3">
              <h4 className="font-extrabold text-sm">قائمة مقاسات الصنف (المتوفر والرصيد لكل مقاس)</h4>
              <table className="w-full text-right border text-xs">
                <thead className="bg-gray-100">
                  <tr>
                    <th className="p-2">المقاس</th>
                    <th className="p-2 text-center">القطر (مم)</th>
                    <th className="p-2 text-center">وزن الشيكارة الفعلي (كجم)</th>
                    <th className="p-2 text-center">الرصيد بالمقاس</th>
                    <th className="p-2 text-center">إجراءات</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {sizes.filter((s) => s.product_id === settingsModalProduct.id).length === 0 ? (
                    <tr><td colSpan={5} className="p-3 text-center text-muted">لا توجد مقاسات مسجلة لهذا الصنف بعد. أضف مقاساً أدناه.</td></tr>
                  ) : sizes.filter((s) => s.product_id === settingsModalProduct.id).map((s) => {
                    const effWeight = resolveEffectiveBagWeightKg({
                      sizeBagWeightKg: s.bag_weight_kg,
                      productBagWeightKg: settingsBagWeight || settingsModalProduct.bag_weight_kg,
                      brandDefaultBagWeightKg: brandDefaultWeight || settingsModalProduct.brand?.default_bag_weight_kg,
                    });
                    return (
                      <tr key={s.id}>
                        <td className="p-2 font-extrabold">{s.size_label}</td>
                        <td className="p-2 text-center">{s.diameter_mm ?? "-"}</td>
                        <td className="p-2 text-center">
                          {effWeight ? `${effWeight} كجم` : "-"}
                          {s.bag_weight_kg != null ? " (مخصص)" : brandDefaultWeight ? " (من الشركة)" : ""}
                        </td>
                        <td className="p-2 text-center font-bold">{Number((sizeBalanceById[s.id] ?? 0).toFixed(3))}</td>
                        <td className="p-2 text-center">
                          <div className="flex justify-center gap-1">
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              onClick={() => {
                                setEditingSizeId(s.id);
                                setNewSizeLabel(s.size_label);
                                setNewSizeDiameter(s.diameter_mm != null ? String(s.diameter_mm) : "");
                                setNewSizeBagWeight(s.bag_weight_kg != null ? String(s.bag_weight_kg) : "");
                                setNewSizeStock(Number(s.stock_qty || 0));
                              }}
                            >
                              تعديل
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              variant="destructive"
                              onClick={async () => {
                                if (!confirm(`حذف المقاس ${s.size_label}؟`)) return;
                                const res = await deleteProductSizeAction(s.id);
                                if (!res.success) { setSettingsError(res.message); return; }
                                await refresh(true);
                              }}
                            >
                              حذف
                            </Button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>

              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  setSettingsBusy(true);
                  setSettingsError("");
                  setSettingsSuccess("");
                  const existingCount = sizes.filter((s) => s.product_id === settingsModalProduct.id).length;
                  const res = await saveProductSizeAction({
                    id: editingSizeId || undefined,
                    product_id: settingsModalProduct.id,
                    warehouse_id: newSizeWarehouseId || null,
                    size_label: newSizeLabel,
                    diameter_mm: newSizeDiameter ? Number(newSizeDiameter) : null,
                    bag_weight_kg: newSizeBagWeight ? Number(newSizeBagWeight) : null,
                    stock_qty: newSizeStock,
                    sort_order: editingSizeId ? 0 : existingCount + 1,
                    is_active: true,
                  });
                  setSettingsBusy(false);
                  if (!res.success) { setSettingsError(res.message); return; }
                  if (res.size) {
                    mutate((prev) => {
                      const nextSizes = editingSizeId
                        ? prev.sizes.map((s) => (s.id === editingSizeId ? res.size : s))
                        : [...prev.sizes, res.size];
                      return { ...prev, sizes: nextSizes };
                    });
                  }
                  setEditingSizeId(null);
                  setNewSizeLabel("");
                  setNewSizeDiameter("");
                  setNewSizeBagWeight("");
                  setNewSizeStock(0);
                  setSettingsSuccess(res.message || "تم حفظ المقاس بنجاح.");
                  await refresh(true);
                }}
                className="grid grid-cols-2 sm:grid-cols-6 gap-2 pt-3 border-t items-end"
              >
                <div>
                  <label className="block font-bold mb-1">اسم المقاس *</label>
                  <input required placeholder="مثال: 12 مم" value={newSizeLabel} onChange={(e) => setNewSizeLabel(e.target.value)} className="w-full h-9 px-2 border rounded-lg font-bold" />
                </div>
                <div>
                  <label className="block font-bold mb-1">القطر (مم)</label>
                  <NumericInput step="0.5" min="0" value={newSizeDiameter} onChange={(e) => setNewSizeDiameter(e.target.value)} className="w-full h-9 px-2 border rounded-lg" />
                </div>
                <div>
                  <label className="block font-bold mb-1">شيكارة مخصصة (كجم)</label>
                  <NumericInput step="0.1" min="0" placeholder="يرث الشركة" value={newSizeBagWeight} onChange={(e) => setNewSizeBagWeight(e.target.value)} className="w-full h-9 px-2 border rounded-lg" />
                </div>
                <div>
                  <label className="block font-bold mb-1">الرصيد بالمخزن</label>
                  <NumericInput step="0.001" min="0" value={newSizeStock} onChange={(e) => setNewSizeStock(Number(e.target.value))} className="w-full h-9 px-2 border rounded-lg font-bold" />
                </div>
                <div>
                  <label className="block font-bold mb-1">المخزن للترحيل</label>
                  <select value={newSizeWarehouseId} onChange={(e) => setNewSizeWarehouseId(e.target.value)} className="w-full h-9 px-2 border rounded-lg font-bold bg-white">
                    <option value="">اختر المخزن</option>
                    {warehouses.filter((w) => !w.is_scrap_yard).map((w) => <option key={w.id} value={w.id}>{w.name_ar}</option>)}
                  </select>
                </div>
                <div className="flex gap-1">
                  <Button type="submit" disabled={settingsBusy} className="flex-1 h-9">{editingSizeId ? "حفظ التعديل" : "إضافة مقاس"}</Button>
                  {editingSizeId && (
                    <Button type="button" variant="outline" className="h-9" onClick={() => { setEditingSizeId(null); setNewSizeLabel(""); setNewSizeDiameter(""); setNewSizeBagWeight(""); setNewSizeStock(0); }}>إلغاء</Button>
                  )}
                </div>
              </form>
            </div>
          </div>
        </div>
      )}

      {showAddProduct && (() => {
        const selectedCategoryName = String(categories.find((c) => c.id === newProd.category_id)?.name_ar || "");
        const selectedUnitCode = String(units.find((u) => u.id === newProd.base_unit_id)?.code || "");
        const isSteelCategory = selectedCategoryName.includes("حديد");
        const isBagUnit = selectedUnitCode === "BAG" || selectedCategoryName.includes("أسمنت") || selectedCategoryName.includes("جبس");
        return (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <form
            noValidate
            onSubmit={async (e) => {
              e.preventDefault();
              setAddProductError("");
              const draft = { ...newProd };
              const nextFieldErrors: { name_ar?: string; current_sale_price?: string } = {};
              if (draft.name_ar.trim().length < 3) {
                nextFieldErrors.name_ar = "اسم الصنف بالعربية مطلوب (3 أحرف على الأقل).";
              }
              if (!Number.isFinite(draft.current_sale_price) || draft.current_sale_price <= 0) {
                nextFieldErrors.current_sale_price = "سعر البيع القطاعي يجب أن يكون أكبر من الصفر.";
              }
              if (Object.keys(nextFieldErrors).length > 0) {
                setAddProductFieldErrors(nextFieldErrors);
                setAddProductError("يرجى تصحيح الحقول المطلوبة قبل حفظ الصنف.");
                return;
              }
              setAddProductFieldErrors({});
              if (draft.current_sale_price < 0 || draft.wholesale_price < 0 || draft.vip_price < 0 || draft.replacement_cost < 0) {
                setAddProductError("الأسعار والتكلفة لا يمكن أن تكون قيماً سالبة.");
                return;
              }
              const res = await createProductAction({
                organization_id: organizationId,
                category_id: draft.category_id,
                barcode: draft.barcode.trim() || null,
                name_ar: draft.name_ar.trim(),
                base_unit_id: draft.base_unit_id,
                steel_diameter_mm: isSteelCategory && draft.steel_diameter_mm ? Number(draft.steel_diameter_mm) : null,
                bag_weight_kg: isBagUnit && draft.bag_weight_kg ? Number(draft.bag_weight_kg) : null,
                current_sale_price: draft.current_sale_price,
                wholesale_price: draft.wholesale_price,
                vip_price: draft.vip_price,
                replacement_cost: draft.replacement_cost,
                vat_exempt: draft.vat_exempt,
                vat_rate_override: draft.vat_rate_override === "" ? null : Number(draft.vat_rate_override),
                min_reorder_qty: draft.min_reorder_qty,
              });
              if (!res.success) {
                setAddProductError(res.message);
                return;
              }
              setShowAddProduct(false);
              setNewProd(createInitialNewProduct(categories?.[0]?.id || "", defaultUnitForCategory(categories?.[0]?.id || "")));
              await refresh(true);
            }}
            className="bg-white rounded-2xl p-6 max-w-lg w-full space-y-3 text-xs max-h-[90vh] overflow-y-auto"
          >
            <div className="flex justify-between items-center border-b pb-2">
              <h3 className="font-extrabold text-base">إضافة صنف جديد للدليل</h3>
              <button type="button" onClick={() => setShowAddProduct(false)}><X className="w-5 h-5" /></button>
            </div>
            {addProductError && <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 font-bold text-rose-800">{addProductError}</p>}
            <div className="grid grid-cols-2 gap-3">
              <div className="col-span-2">
                <label htmlFor="add-product-name" className="block font-bold mb-1">اسم الصنف *</label>
                <input
                  id="add-product-name"
                  required
                  value={newProd.name_ar}
                  onChange={(e) => {
                    setNewProd({ ...newProd, name_ar: e.target.value });
                    if (addProductFieldErrors.name_ar) setAddProductFieldErrors((prev) => ({ ...prev, name_ar: undefined }));
                  }}
                  aria-invalid={!!addProductFieldErrors.name_ar}
                  className={`w-full h-9 px-3 border rounded-lg ${addProductFieldErrors.name_ar ? "border-rose-500 bg-rose-50/40" : ""}`}
                />
                {addProductFieldErrors.name_ar && <p className="mt-1 text-[11px] font-bold text-rose-700">{addProductFieldErrors.name_ar}</p>}
              </div>
              <div>
                <label className="block font-bold mb-1">الباركود (اختياري)</label>
                <input placeholder="امسح أو اكتب الباركود..." value={newProd.barcode} onChange={(e) => setNewProd({ ...newProd, barcode: e.target.value })} className="w-full h-9 px-3 border rounded-lg font-mono" />
              </div>
              <div>
                <label className="block font-bold mb-1">حد إعادة الطلب (الحد الأدنى)</label>
                <NumericInput min="0" step="0.001" value={newProd.min_reorder_qty} onChange={(e) => setNewProd({ ...newProd, min_reorder_qty: Math.max(0, Number(e.target.value)) })} className="w-full h-9 px-2 border rounded-lg font-bold" />
              </div>
              <div>
                <label className="block font-bold mb-1">التصنيف</label>
                <select
                  value={newProd.category_id}
                  onChange={(e) => {
                    const nextCatId = e.target.value;
                    setNewProd({ ...newProd, category_id: nextCatId, base_unit_id: defaultUnitForCategory(nextCatId) });
                  }}
                  className="w-full h-9 px-2 border rounded-lg font-bold"
                >
                  {categories.map((c) => <option key={c.id} value={c.id}>{c.name_ar}</option>)}
                </select>
              </div>
              <div>
                <label className="block font-bold mb-1">وحدة الأساس</label>
                <select value={newProd.base_unit_id} onChange={(e) => setNewProd({ ...newProd, base_unit_id: e.target.value })} className="w-full h-9 px-2 border rounded-lg font-bold">
                  {units.map((u) => <option key={u.id} value={u.id}>{u.name_ar}</option>)}
                </select>
              </div>
              {isSteelCategory && (
                <div>
                  <label className="block font-bold mb-1">قطر السيخ (مم)</label>
                  <NumericInput step="0.5" min="0" value={newProd.steel_diameter_mm} onChange={(e) => setNewProd({ ...newProd, steel_diameter_mm: e.target.value })} className="w-full h-9 px-2 border rounded-lg" />
                </div>
              )}
              {isBagUnit && (
                <div>
                  <label className="block font-bold mb-1">وزن الشيكارة (كجم)</label>
                  <NumericInput step="1" min="0" value={newProd.bag_weight_kg} onChange={(e) => setNewProd({ ...newProd, bag_weight_kg: e.target.value })} className="w-full h-9 px-2 border rounded-lg" />
                </div>
              )}
              <div>
                <label htmlFor="add-product-retail-price" className="block font-bold mb-1">سعر البيع القطاعي *</label>
                <NumericInput
                  id="add-product-retail-price"
                  required
                  min="0"
                  step="0.01"
                  value={roundMoney(newProd.current_sale_price)}
                  onChange={(e) => {
                    setNewProd({ ...newProd, current_sale_price: roundMoney(e.target.value) });
                    if (addProductFieldErrors.current_sale_price) setAddProductFieldErrors((prev) => ({ ...prev, current_sale_price: undefined }));
                  }}
                  aria-invalid={!!addProductFieldErrors.current_sale_price}
                  className={`w-full h-9 px-2 border rounded-lg font-bold ${addProductFieldErrors.current_sale_price ? "border-rose-500 bg-rose-50/40" : ""}`}
                />
                {addProductFieldErrors.current_sale_price && <p className="mt-1 text-[11px] font-bold text-rose-700">{addProductFieldErrors.current_sale_price}</p>}
              </div>
              <div>
                <label className="block font-bold mb-1">سعر المقاول / الجملة (اختياري)</label>
                <NumericInput min="0" step="0.01" placeholder="تلقائي إذا تُرك 0" value={roundMoney(newProd.wholesale_price)} onChange={(e) => setNewProd({ ...newProd, wholesale_price: roundMoney(e.target.value) })} className="w-full h-9 px-2 border rounded-lg font-bold" />
              </div>
              <div>
                <label className="block font-bold mb-1">سعر VIP (اختياري)</label>
                <NumericInput min="0" step="0.01" placeholder="تلقائي إذا تُرك 0" value={roundMoney(newProd.vip_price)} onChange={(e) => setNewProd({ ...newProd, vip_price: roundMoney(e.target.value) })} className="w-full h-9 px-2 border rounded-lg font-bold" />
              </div>
              <div>
                <label className="block font-bold mb-1">تكلفة التوريد الحالية</label>
                <NumericInput required min="0" step="0.01" value={roundMoney(newProd.replacement_cost)} onChange={(e) => setNewProd({ ...newProd, replacement_cost: roundMoney(e.target.value) })} className="w-full h-9 px-2 border rounded-lg font-bold" />
              </div>
              <label className="col-span-2 flex items-center gap-2 font-bold">
                <input type="checkbox" checked={newProd.vat_exempt} onChange={(event) => setNewProd({ ...newProd, vat_exempt: event.target.checked })} />
                <span>الصنف معفى من ضريبة القيمة المضافة</span>
              </label>
              <div className="col-span-2">
                <label className="block font-bold mb-1">معدل خاص للصنف (%)، اتركه فارغًا لاستخدام معدل الشركة</label>
                <NumericInput min="0" max="100" step="0.01" value={newProd.vat_rate_override} onChange={(event) => setNewProd({ ...newProd, vat_rate_override: event.target.value })} className="w-full h-9 px-2 border rounded-lg" disabled={newProd.vat_exempt} />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="outline" onClick={() => setShowAddProduct(false)}>إلغاء</Button>
              <Button type="submit">حفظ الصنف</Button>
            </div>
          </form>
        </div>
        );
      })()}
    </AppShell>
  );
}
