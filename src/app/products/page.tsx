"use client";

import React, { useEffect, useState } from "react";
import { Package, PlusCircle, Search, Edit3, History, X } from "lucide-react";
import { AppShell } from "@/components/layout/app-shell";
import { Button } from "@/components/ui/button";
import { formatCurrency, formatDate } from "@/lib/utils";
import { createClient } from "@/lib/supabase/client";
import { updateProductPriceAction, createProductAction } from "@/server/actions/products";

const ORG_ID = "a0000000-0000-0000-0000-000000000001";

export default function ProductsPage() {
  const [products, setProducts] = useState<any[]>([]);
  const [categories, setCategories] = useState<any[]>([]);
  const [units, setUnits] = useState<any[]>([]);
  const [priceHistory, setPriceHistory] = useState<any[]>([]);
  const [searchTerm, setSearchTerm] = useState("");
  const [loading, setLoading] = useState(true);

  const [priceModalProduct, setPriceModalProduct] = useState<any>(null);
  const [priceType, setPriceType] = useState<"SALE_PRICE" | "WHOLESALE_PRICE" | "VIP_PRICE" | "REPLACEMENT_COST">("SALE_PRICE");
  const [newPriceVal, setNewPriceVal] = useState(0);
  const [priceReason, setPriceReason] = useState("تحديث أسعار السوق اليومي");

  const [showAddProduct, setShowAddProduct] = useState(false);
  const [newProd, setNewProd] = useState({
    code: "",
    name_ar: "",
    category_id: "",
    base_unit_id: "",
    steel_diameter_mm: "",
    bag_weight_kg: "",
    current_sale_price: 0,
    wholesale_price: 0,
    vip_price: 0,
    replacement_cost: 0,
    min_reorder_qty: 10,
  });

  const loadData = async () => {
    setLoading(true);
    const supabase = createClient();
    const [{ data: prods }, { data: cats }, { data: u }, { data: hist }] = await Promise.all([
      supabase.from("products").select("*, category:product_categories(name_ar), unit:units(name_ar)").order("name_ar"),
      supabase.from("product_categories").select("*").order("name_ar"),
      supabase.from("units").select("*").order("name_ar"),
      supabase.from("product_price_history").select("*, product:products(name_ar)").order("effective_at", { ascending: false }).limit(20),
    ]);

    setProducts(prods || []);
    setCategories(cats || []);
    setUnits(u || []);
    setPriceHistory(hist || []);
    if (cats?.[0]) setNewProd((prev) => ({ ...prev, category_id: prev.category_id || cats[0].id }));
    if (u?.[0]) setNewProd((prev) => ({ ...prev, base_unit_id: prev.base_unit_id || u[0].id }));
    setLoading(false);
  };

  useEffect(() => {
    void loadData();
  }, []);

  const filtered = products.filter(
    (p) => !searchTerm.trim() || p.name_ar.toLowerCase().includes(searchTerm.toLowerCase()) || p.code.toLowerCase().includes(searchTerm.toLowerCase())
  );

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
          <Button onClick={() => setShowAddProduct(true)}>
            <PlusCircle className="w-4 h-4" />
            <span>إضافة صنف جديد</span>
          </Button>
        </div>

        <div className="relative max-w-md">
          <Search className="w-4 h-4 text-muted absolute right-3 top-2.5" />
          <input
            type="text"
            placeholder="بحث باسم الصنف أو الكود..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="w-full h-9 pr-9 pl-3 bg-surface border border-border rounded-element text-xs"
          />
        </div>

        <div className="bg-surface border border-border rounded-card overflow-x-auto shadow-card">
          <table className="w-full text-right text-xs">
            <thead className="bg-[#f8fafc] border-b text-muted">
              <tr>
                <th className="p-3.5 font-extrabold">الصنف والكود</th>
                <th className="p-3.5 font-extrabold">التصنيف والوحدة</th>
                <th className="p-3.5 font-extrabold text-center">سعر القطاعي</th>
                <th className="p-3.5 font-extrabold text-center">سعر المقاول (جملة)</th>
                <th className="p-3.5 font-extrabold text-center">سعر VIP</th>
                <th className="p-3.5 font-extrabold text-center">سعر التوريد الحالي</th>
                <th className="p-3.5 font-extrabold text-center">تعديل سريع</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/70">
              {loading ? (
                <tr><td colSpan={7} className="p-8 text-center text-muted">جاري التحميل...</td></tr>
              ) : filtered.map((p) => (
                <tr key={p.id} className="hover:bg-[#fafbfd]">
                  <td className="p-3.5 font-bold">
                    {p.name_ar}
                    <span className="block text-[10px] text-muted">{p.code} {p.steel_diameter_mm ? `| قطر ${p.steel_diameter_mm} مم` : ""}</span>
                  </td>
                  <td className="p-3.5 text-muted">
                    {p.category?.name_ar} ({p.unit?.name_ar})
                  </td>
                  <td className="p-3.5 text-center font-black text-brand">{formatCurrency(Number(p.current_sale_price))}</td>
                  <td className="p-3.5 text-center font-bold">{formatCurrency(Number(p.wholesale_price || p.current_sale_price))}</td>
                  <td className="p-3.5 text-center font-bold text-blue-700">{formatCurrency(Number(p.vip_price || p.current_sale_price))}</td>
                  <td className="p-3.5 text-center text-muted">{formatCurrency(Number(p.replacement_cost))}</td>
                  <td className="p-3.5 text-center">
                    <Button
                      size="sm"
                      variant="soft"
                      onClick={() => {
                        setPriceModalProduct(p);
                        setPriceType("SALE_PRICE");
                        setNewPriceVal(Number(p.current_sale_price));
                      }}
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                      <span>تحديث السعر</span>
                    </Button>
                  </td>
                </tr>
              ))}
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
                <span>من <strong>{formatCurrency(Number(h.old_price))}</strong> إلى <strong className="text-brand">{formatCurrency(Number(h.new_price))}</strong> — {h.reason}</span>
                <span className="text-muted">{formatDate(h.effective_at)}</span>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Update Price Modal */}
      {priceModalProduct && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              await updateProductPriceAction({
                productId: priceModalProduct.id,
                priceType,
                newPrice: newPriceVal,
                reason: priceReason,
              });
              setPriceModalProduct(null);
              await loadData();
            }}
            className="bg-white rounded-2xl p-6 max-w-md w-full space-y-3 text-xs"
          >
            <div className="flex justify-between items-center border-b pb-2">
              <h3 className="font-extrabold text-base">تحديث سعر: {priceModalProduct.name_ar}</h3>
              <button type="button" onClick={() => setPriceModalProduct(null)}><X className="w-5 h-5" /></button>
            </div>
            <div>
              <label className="block font-bold mb-1">الشريحة</label>
              <select value={priceType} onChange={(e) => setPriceType(e.target.value as any)} className="w-full h-9 px-2 border rounded-lg font-bold">
                <option value="SALE_PRICE">سعر البيع القطاعي</option>
                <option value="WHOLESALE_PRICE">سعر الجملة / المقاول</option>
                <option value="VIP_PRICE">سعر كبار العملاء VIP</option>
                <option value="REPLACEMENT_COST">تكلفة التوريد الحالية</option>
              </select>
            </div>
            <div>
              <label className="block font-bold mb-1">السعر الجديد</label>
              <input type="number" step="0.5" required value={newPriceVal} onChange={(e) => setNewPriceVal(Number(e.target.value))} className="w-full h-10 px-3 border rounded-lg font-black" />
            </div>
            <div>
              <label className="block font-bold mb-1">السبب *</label>
              <input required value={priceReason} onChange={(e) => setPriceReason(e.target.value)} className="w-full h-9 px-3 border rounded-lg" />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="outline" onClick={() => setPriceModalProduct(null)}>إلغاء</Button>
              <Button type="submit">حفظ السعر</Button>
            </div>
          </form>
        </div>
      )}

      {/* Add Product Modal */}
      {showAddProduct && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              await createProductAction({
                organization_id: ORG_ID,
                category_id: newProd.category_id,
                code: newProd.code || `PRD-${Date.now().toString().slice(-4)}`,
                name_ar: newProd.name_ar,
                base_unit_id: newProd.base_unit_id,
                steel_diameter_mm: newProd.steel_diameter_mm ? Number(newProd.steel_diameter_mm) : null,
                bag_weight_kg: newProd.bag_weight_kg ? Number(newProd.bag_weight_kg) : null,
                current_sale_price: newProd.current_sale_price,
                wholesale_price: newProd.wholesale_price,
                vip_price: newProd.vip_price,
                replacement_cost: newProd.replacement_cost,
                min_reorder_qty: newProd.min_reorder_qty,
              });
              setShowAddProduct(false);
              await loadData();
            }}
            className="bg-white rounded-2xl p-6 max-w-lg w-full space-y-3 text-xs max-h-[90vh] overflow-y-auto"
          >
            <div className="flex justify-between items-center border-b pb-2">
              <h3 className="font-extrabold text-base">إضافة صنف جديد للدليل</h3>
              <button type="button" onClick={() => setShowAddProduct(false)}><X className="w-5 h-5" /></button>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="col-span-2">
                <label className="block font-bold mb-1">اسم الصنف *</label>
                <input required value={newProd.name_ar} onChange={(e) => setNewProd({ ...newProd, name_ar: e.target.value })} className="w-full h-9 px-3 border rounded-lg" />
              </div>
              <div>
                <label className="block font-bold mb-1">التصنيف</label>
                <select value={newProd.category_id} onChange={(e) => setNewProd({ ...newProd, category_id: e.target.value })} className="w-full h-9 px-2 border rounded-lg font-bold">
                  {categories.map((c) => <option key={c.id} value={c.id}>{c.name_ar}</option>)}
                </select>
              </div>
              <div>
                <label className="block font-bold mb-1">وحدة الأساس</label>
                <select value={newProd.base_unit_id} onChange={(e) => setNewProd({ ...newProd, base_unit_id: e.target.value })} className="w-full h-9 px-2 border rounded-lg font-bold">
                  {units.map((u) => <option key={u.id} value={u.id}>{u.name_ar}</option>)}
                </select>
              </div>
              <div>
                <label className="block font-bold mb-1">قطر السيخ مم (للحديد فقط)</label>
                <input type="number" step="0.5" value={newProd.steel_diameter_mm} onChange={(e) => setNewProd({ ...newProd, steel_diameter_mm: e.target.value })} className="w-full h-9 px-2 border rounded-lg" />
              </div>
              <div>
                <label className="block font-bold mb-1">وزن الشيكارة كجم (للأسمنت فقط)</label>
                <input type="number" step="1" value={newProd.bag_weight_kg} onChange={(e) => setNewProd({ ...newProd, bag_weight_kg: e.target.value })} className="w-full h-9 px-2 border rounded-lg" />
              </div>
              <div>
                <label className="block font-bold mb-1">سعر البيع القطاعي</label>
                <input type="number" required value={newProd.current_sale_price} onChange={(e) => setNewProd({ ...newProd, current_sale_price: Number(e.target.value) })} className="w-full h-9 px-2 border rounded-lg font-bold" />
              </div>
              <div>
                <label className="block font-bold mb-1">تكلفة التوريد الحالية</label>
                <input type="number" required value={newProd.replacement_cost} onChange={(e) => setNewProd({ ...newProd, replacement_cost: Number(e.target.value) })} className="w-full h-9 px-2 border rounded-lg font-bold" />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="outline" onClick={() => setShowAddProduct(false)}>إلغاء</Button>
              <Button type="submit">حفظ الصنف</Button>
            </div>
          </form>
        </div>
      )}
    </AppShell>
  );
}
