"use client";

import React, { useEffect, useState } from "react";
import {
  Boxes,
  ArrowRightLeft,
  SlidersHorizontal,
  AlertTriangle,
  Search,
  BookmarkCheck,
  ShieldCheck,
  X,
} from "lucide-react";
import { AppShell } from "@/components/layout/app-shell";
import { StatCard } from "@/components/ui/stat-card";
import { Button } from "@/components/ui/button";
import { formatCurrency } from "@/lib/utils";
import { createClient } from "@/lib/supabase/client";
import { createStockAdjustmentAction, transferStockAction } from "@/server/actions/inventory";

interface StockRow {
  productId: string;
  warehouseId: string;
  productCode: string;
  productName: string;
  warehouseName: string;
  isScrapYard: boolean;
  unitName: string;
  unitCode: string;
  bagWeightKg: number | null;
  physicalQty: number;
  reservedQty: number;
  availableFreeQty: number;
  minReorder: number;
  replacementCost: number;
}

const ORG_ID = "a0000000-0000-0000-0000-000000000001";

export default function InventoryPage() {
  const [rows, setRows] = useState<StockRow[]>([]);
  const [warehouses, setWarehouses] = useState<any[]>([]);
  const [products, setProducts] = useState<any[]>([]);
  const [selectedWh, setSelectedWh] = useState("ALL");
  const [searchQuery, setSearchQuery] = useState("");
  const [loading, setLoading] = useState(true);

  const [showTransfer, setShowTransfer] = useState(false);
  const [trSourceWh, setTrSourceWh] = useState("");
  const [trTargetWh, setTrTargetWh] = useState("");
  const [trProduct, setTrProduct] = useState("");
  const [trQty, setTrQty] = useState(1);
  const [trReason, setTrReason] = useState("");

  const [showAdjust, setShowAdjust] = useState(false);
  const [adjWh, setAdjWh] = useState("");
  const [adjProduct, setAdjProduct] = useState("");
  const [adjType, setAdjType] = useState<"ADD" | "SUB">("ADD");
  const [adjQty, setAdjQty] = useState(1);
  const [adjReason, setAdjReason] = useState("");
  const [busy, setBusy] = useState(false);

  const loadInventory = async () => {
    setLoading(true);
    const supabase = createClient();

    const [{ data: whs }, { data: prods }, { data: units }, { data: movements }, { data: resData }] =
      await Promise.all([
        supabase.from("warehouses").select("*").eq("is_active", true).order("name_ar"),
        supabase.from("products").select("*").eq("is_active", true).order("name_ar"),
        supabase.from("units").select("id,code,name_ar"),
        supabase.from("stock_movements").select("warehouse_id,product_id,quantity"),
        supabase
          .from("reservations")
          .select("warehouse_id, status, reservation_lines(product_id, base_quantity, fulfilled_base_qty)")
          .in("status", ["RESERVED", "PARTIAL_DELIVERY"]),
      ]);

    setWarehouses(whs || []);
    setProducts(prods || []);
    if (whs?.[0]) {
      setTrSourceWh(whs[0].id);
      setAdjWh(whs[0].id);
    }
    if (whs?.[1]) setTrTargetWh(whs[1].id);
    if (prods?.[0]) {
      setTrProduct(prods[0].id);
      setAdjProduct(prods[0].id);
    }

    const unitMap = new Map((units || []).map((u: any) => [u.id, u]));

    // Aggregate physical movements per (warehouse_id, product_id)
    const physicalMap = new Map<string, number>();
    (movements || []).forEach((m: any) => {
      const k = `${m.warehouse_id}::${m.product_id}`;
      physicalMap.set(k, (physicalMap.get(k) || 0) + Number(m.quantity || 0));
    });

    // Aggregate unfulfilled reservations per (warehouse_id, product_id) - NEVER deducted from physical!
    const reservedMap = new Map<string, number>();
    (resData || []).forEach((r: any) => {
      (r.reservation_lines || []).forEach((rl: any) => {
        const rem = Math.max(0, Number(rl.base_quantity || 0) - Number(rl.fulfilled_base_qty || 0));
        const k = `${r.warehouse_id}::${rl.product_id}`;
        reservedMap.set(k, (reservedMap.get(k) || 0) + rem);
      });
    });

    const compiled: StockRow[] = [];
    (whs || []).forEach((w: any) => {
      (prods || []).forEach((p: any) => {
        const k = `${w.id}::${p.id}`;
        const physical = Number((physicalMap.get(k) || 0).toFixed(3));
        const reserved = Number((reservedMap.get(k) || 0).toFixed(3));
        if (physical !== 0 || reserved !== 0 || p.default_warehouse_id === w.id) {
          const u = unitMap.get(p.base_unit_id);
          compiled.push({
            productId: p.id,
            warehouseId: w.id,
            productCode: p.code,
            productName: p.name_ar,
            warehouseName: w.name_ar,
            isScrapYard: Boolean(w.is_scrap_yard),
            unitName: u?.name_ar || "وحدة",
            unitCode: u?.code || "",
            bagWeightKg: p.bag_weight_kg ? Number(p.bag_weight_kg) : null,
            physicalQty: physical,
            reservedQty: reserved,
            availableFreeQty: Number((physical - reserved).toFixed(3)),
            minReorder: Number(p.min_reorder_qty || 0),
            replacementCost: Number(p.replacement_cost || 0),
          });
        }
      });
    });

    setRows(compiled);
    setLoading(false);
  };

  useEffect(() => {
    void loadInventory();
  }, []);

  const filtered = rows.filter((r) => {
    const matchesWh = selectedWh === "ALL" || r.warehouseId === selectedWh;
    const matchesSearch =
      !searchQuery.trim() ||
      r.productName.toLowerCase().includes(searchQuery.toLowerCase()) ||
      r.productCode.toLowerCase().includes(searchQuery.toLowerCase());
    return matchesWh && matchesSearch;
  });

  const totalValuation = rows.reduce((s, r) => s + Math.max(0, r.physicalQty) * r.replacementCost, 0);
  const totalReservedItems = rows.filter((r) => r.reservedQty > 0).length;
  const lowStockCount = rows.filter((r) => !r.isScrapYard && r.availableFreeQty <= r.minReorder).length;

  return (
    <AppShell title="المخزون والساحات والرصيد المحجوز" breadcrumb="المخزون والجرد">
      <div className="space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h1 className="text-xl md:text-2xl font-extrabold flex items-center gap-2">
              <Boxes className="w-6 h-6 text-brand" />
              <span>أرصدة المخازن والساحات (الفعلي vs المحجوز vs المتاح)</span>
            </h1>
            <p className="text-xs text-muted mt-1">
              الكميات المحجوزة تظهر منفصلة ولا تُخصم من الرصيد الفعلي إلا بعد إصدار فاتورة بيع بالمحجوز
            </p>
          </div>
          <div className="flex gap-2">
            <Button variant="secondary" onClick={() => setShowTransfer(true)}>
              <ArrowRightLeft className="w-4 h-4" />
              <span>تحويل بين المخازن / للتوالف</span>
            </Button>
            <Button variant="default" onClick={() => setShowAdjust(true)}>
              <SlidersHorizontal className="w-4 h-4" />
              <span>تسوية جردية</span>
            </Button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
          <StatCard title="القيمة التقديرية للمخزون" value={formatCurrency(totalValuation)} icon={<ShieldCheck className="w-5 h-5 text-brand" />} />
          <StatCard title="أصناف بها حجوزات مفتوحة" value={totalReservedItems} subtitle="غير مخصومة من الفعلي" icon={<BookmarkCheck className="w-5 h-5 text-blue-600" />} />
          <StatCard title="تنبيهات حد الطلب" value={lowStockCount} icon={<AlertTriangle className="w-5 h-5 text-amber-600" />} />
          <StatCard title="عدد المخازن والساحات" value={warehouses.length} icon={<Boxes className="w-5 h-5 text-emerald-600" />} />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex gap-1.5 flex-wrap">
            <button
              onClick={() => setSelectedWh("ALL")}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold border ${
                selectedWh === "ALL" ? "bg-brand text-white border-brand" : "bg-surface border-border text-muted"
              }`}
            >
              كل المخازن
            </button>
            {warehouses.map((w) => (
              <button
                key={w.id}
                onClick={() => setSelectedWh(w.id)}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold border ${
                  selectedWh === w.id ? "bg-nav text-white border-nav" : "bg-surface border-border text-muted"
                }`}
              >
                {w.is_scrap_yard ? "⚠️ " : ""}
                {w.name_ar}
              </button>
            ))}
          </div>

          <div className="relative min-w-[240px]">
            <Search className="w-4 h-4 text-muted absolute right-3 top-2.5" />
            <input
              type="text"
              placeholder="بحث باسم الصنف أو الكود..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full h-9 pr-9 pl-3 bg-surface border border-border rounded-element text-xs"
            />
          </div>
        </div>

        <div className="bg-surface border border-border rounded-card overflow-x-auto shadow-card">
          <table className="w-full text-right text-xs">
            <thead className="bg-[#f8fafc] border-b border-border text-muted">
              <tr>
                <th className="p-3.5 font-extrabold">الصنف</th>
                <th className="p-3.5 font-extrabold">المخزن</th>
                <th className="p-3.5 font-extrabold text-center">الرصيد الفعلي بالمخزن</th>
                <th className="p-3.5 font-extrabold text-center">المحجوز للعملاء</th>
                <th className="p-3.5 font-extrabold text-center">المتاح الحر للبيع</th>
                <th className="p-3.5 font-extrabold text-left">تقييم التكلفة</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/70">
              {loading ? (
                <tr><td colSpan={6} className="p-8 text-center text-muted">جاري حساب الأرصدة...</td></tr>
              ) : filtered.length === 0 ? (
                <tr><td colSpan={6} className="p-8 text-center text-muted">لا توجد أرصدة مخزنية مسجلة في هذا العرض بعد</td></tr>
              ) : filtered.map((r) => {
                const bagsInTons = r.unitCode === "BAG" && r.bagWeightKg ? Number(((r.physicalQty * r.bagWeightKg) / 1000).toFixed(2)) : null;
                return (
                  <tr key={`${r.warehouseId}-${r.productId}`} className="hover:bg-[#fafbfd]">
                    <td className="p-3.5 font-bold">
                      {r.productName}
                      <span className="block text-[10px] text-muted">{r.productCode}</span>
                    </td>
                    <td className="p-3.5">
                      <span className={r.isScrapYard ? "text-amber-700 font-bold" : ""}>{r.warehouseName}</span>
                    </td>
                    <td className="p-3.5 text-center font-black text-foreground">
                      {r.physicalQty} {r.unitName}
                      {bagsInTons !== null && (
                        <span className="block text-[10px] text-muted">({bagsInTons} طن)</span>
                      )}
                    </td>
                    <td className="p-3.5 text-center font-bold text-blue-600">
                      {r.reservedQty > 0 ? `${r.reservedQty} ${r.unitName}` : "0"}
                    </td>
                    <td className="p-3.5 text-center">
                      <span
                        className={`px-2.5 py-1 rounded-full font-black ${
                          r.availableFreeQty <= r.minReorder ? "bg-rose-50 text-rose-700" : "bg-emerald-50 text-emerald-700"
                        }`}
                      >
                        {r.availableFreeQty} {r.unitName}
                      </span>
                    </td>
                    <td className="p-3.5 text-left font-bold">
                      {formatCurrency(Math.max(0, r.physicalQty) * r.replacementCost)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Transfer Modal */}
      {showTransfer && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setBusy(true);
              try {
                await transferStockAction({
                  organization_id: ORG_ID,
                  source_warehouse_id: trSourceWh,
                  target_warehouse_id: trTargetWh,
                  product_id: trProduct,
                  quantity: trQty,
                  reason: trReason,
                });
                setShowTransfer(false);
                await loadInventory();
              } catch (err: any) {
                alert(err.message);
              } finally {
                setBusy(false);
              }
            }}
            className="bg-white rounded-2xl p-6 max-w-md w-full space-y-3 text-xs"
          >
            <div className="flex justify-between items-center border-b pb-2">
              <h3 className="font-extrabold text-base">تحويل كميات بين المخازن / عنبر التوالف</h3>
              <button type="button" onClick={() => setShowTransfer(false)}><X className="w-5 h-5" /></button>
            </div>
            <div>
              <label className="block font-bold mb-1">من مخزن</label>
              <select value={trSourceWh} onChange={(e) => setTrSourceWh(e.target.value)} className="w-full h-9 px-2 border rounded-lg font-bold">
                {warehouses.map((w) => <option key={w.id} value={w.id}>{w.name_ar}</option>)}
              </select>
            </div>
            <div>
              <label className="block font-bold mb-1">إلى مخزن</label>
              <select value={trTargetWh} onChange={(e) => setTrTargetWh(e.target.value)} className="w-full h-9 px-2 border rounded-lg font-bold">
                {warehouses.map((w) => <option key={w.id} value={w.id}>{w.name_ar}</option>)}
              </select>
            </div>
            <div>
              <label className="block font-bold mb-1">الصنف</label>
              <select value={trProduct} onChange={(e) => setTrProduct(e.target.value)} className="w-full h-9 px-2 border rounded-lg font-bold">
                {products.map((p) => <option key={p.id} value={p.id}>{p.name_ar}</option>)}
              </select>
            </div>
            <div>
              <label className="block font-bold mb-1">الكمية المحولة</label>
              <input type="number" step="0.001" required value={trQty} onChange={(e) => setTrQty(Number(e.target.value))} className="w-full h-9 px-2 border rounded-lg font-bold" />
            </div>
            <div>
              <label className="block font-bold mb-1">السبب (مثال: تحويل شكائر رطبة للتوالف)</label>
              <input required value={trReason} onChange={(e) => setTrReason(e.target.value)} className="w-full h-9 px-2 border rounded-lg" />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="outline" onClick={() => setShowTransfer(false)}>إلغاء</Button>
              <Button type="submit" disabled={busy}>{busy ? "جاري التحويل..." : "تنفيذ التحويل"}</Button>
            </div>
          </form>
        </div>
      )}

      {/* Adjust Modal */}
      {showAdjust && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setBusy(true);
              try {
                await createStockAdjustmentAction({
                  organization_id: ORG_ID,
                  warehouse_id: adjWh,
                  product_id: adjProduct,
                  adjustment_type: adjType,
                  quantity: adjQty,
                  reason: adjReason,
                });
                setShowAdjust(false);
                await loadInventory();
              } catch (err: any) {
                alert(err.message);
              } finally {
                setBusy(false);
              }
            }}
            className="bg-white rounded-2xl p-6 max-w-md w-full space-y-3 text-xs"
          >
            <div className="flex justify-between items-center border-b pb-2">
              <h3 className="font-extrabold text-base">تسوية جردية (زيادة أو عجز)</h3>
              <button type="button" onClick={() => setShowAdjust(false)}><X className="w-5 h-5" /></button>
            </div>
            <div>
              <label className="block font-bold mb-1">المخزن</label>
              <select value={adjWh} onChange={(e) => setAdjWh(e.target.value)} className="w-full h-9 px-2 border rounded-lg font-bold">
                {warehouses.map((w) => <option key={w.id} value={w.id}>{w.name_ar}</option>)}
              </select>
            </div>
            <div>
              <label className="block font-bold mb-1">الصنف</label>
              <select value={adjProduct} onChange={(e) => setAdjProduct(e.target.value)} className="w-full h-9 px-2 border rounded-lg font-bold">
                {products.map((p) => <option key={p.id} value={p.id}>{p.name_ar}</option>)}
              </select>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block font-bold mb-1">النوع</label>
                <select value={adjType} onChange={(e) => setAdjType(e.target.value as any)} className="w-full h-9 px-2 border rounded-lg font-bold">
                  <option value="ADD">إضافة رصيد (+)</option>
                  <option value="SUB">خصم عجز (-)</option>
                </select>
              </div>
              <div>
                <label className="block font-bold mb-1">الكمية</label>
                <input type="number" step="0.001" required value={adjQty} onChange={(e) => setAdjQty(Number(e.target.value))} className="w-full h-9 px-2 border rounded-lg font-bold" />
              </div>
            </div>
            <div>
              <label className="block font-bold mb-1">السبب (إجباري)</label>
              <input required value={adjReason} onChange={(e) => setAdjReason(e.target.value)} className="w-full h-9 px-2 border rounded-lg" />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="outline" onClick={() => setShowAdjust(false)}>إلغاء</Button>
              <Button type="submit" disabled={busy}>{busy ? "جاري الحفظ..." : "تسجيل التسوية"}</Button>
            </div>
          </form>
        </div>
      )}
    </AppShell>
  );
}
