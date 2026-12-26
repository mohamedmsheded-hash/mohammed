"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import {
  Boxes,
  ArrowRightLeft,
  SlidersHorizontal,
  AlertTriangle,
  Search,
  BookmarkCheck,
  ShieldCheck,
  X,
  Plus,
  Pencil,
  Archive,
  RotateCcw,
} from "lucide-react";
import { AppShell } from "@/components/layout/app-shell";
import { StatCard } from "@/components/ui/stat-card";
import { Button } from "@/components/ui/button";
import { NumericInput } from "@/components/ui/numeric-input";
import { formatCurrency, formatUnitLabel } from "@/lib/utils";
import { computeLowStockAlerts } from "@/lib/low-stock";
import { createClient } from "@/lib/supabase/client";
import { useRealtimeRefresh } from "@/lib/supabase/realtime";
import { kgToTons, tonsToKg } from "@/lib/weight-conversion";
import { isProductionRuntime, isTestEntityName, isTestProductRecord } from "@/lib/product-guards";
import { createStockAdjustmentAction, transferStockAction, type StockAdjustmentFieldErrors } from "@/server/actions/inventory";
import { saveWarehouseAction, setWarehouseActiveAction } from "@/server/actions/masters";
import { useShell } from "@/components/layout/shell-context";
import { hasPermission } from "@/lib/auth/permissions";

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

export default function InventoryPage() {
  const { organizationId, userAccess, activeBranchId } = useShell();
  const canManageWarehouses = hasPermission(userAccess?.roleCode || "", userAccess?.permissions, "admin_system_settings");
  const canTransferStock = hasPermission(userAccess?.roleCode || "", userAccess?.permissions, "inventory_transfer");
  const canAdjustStock = hasPermission(userAccess?.roleCode || "", userAccess?.permissions, "inventory_adjust");
  const [rows, setRows] = useState<StockRow[]>([]);
  const [warehouses, setWarehouses] = useState<any[]>([]);
  const [allWarehouses, setAllWarehouses] = useState<any[]>([]);
  const [products, setProducts] = useState<any[]>([]);
  const [unitsList, setUnitsList] = useState<any[]>([]);
  const [productSizes, setProductSizes] = useState<any[]>([]);
  const [rawBalances, setRawBalances] = useState<any[]>([]);
  const [rawReservations, setRawReservations] = useState<any[]>([]);
  const [sizeRows, setSizeRows] = useState<Array<{
    productId: string;
    productName: string;
    productCode: string;
    sizeId: string;
    sizeLabel: string;
    unitLabel: string;
    totalStockQty: number;
    warehouseBreakdown: Array<{ warehouseId: string; warehouseName: string; qty: number }>;
  }>>([]);
  const [viewMode, setViewMode] = useState<"WAREHOUSES" | "SIZES">("WAREHOUSES");
  const [selectedWh, setSelectedWh] = useState("ALL");
  const [searchQuery, setSearchQuery] = useState("");
  const [visibleStockCount, setVisibleStockCount] = useState(12);
  const [loading, setLoading] = useState(true);
  const [noAssignedWarehouse, setNoAssignedWarehouse] = useState(false);
  const [isScopedUser, setIsScopedUser] = useState(false);

  const [showTransfer, setShowTransfer] = useState(false);
  const [trSourceWh, setTrSourceWh] = useState("");
  const [trTargetWh, setTrTargetWh] = useState("");
  const [trProduct, setTrProduct] = useState("");
  const [trSizeId, setTrSizeId] = useState("");
  const [trQty, setTrQty] = useState(1);
  const [trReason, setTrReason] = useState("");
  const [transferError, setTransferError] = useState("");

  const [showAdjust, setShowAdjust] = useState(false);
  const [adjWh, setAdjWh] = useState("");
  const [adjProduct, setAdjProduct] = useState("");
  const [adjSizeId, setAdjSizeId] = useState("");
  const [adjType, setAdjType] = useState<"ADD" | "SUB">("ADD");
  const [adjQty, setAdjQty] = useState<string>("");
  const [adjReason, setAdjReason] = useState("");
  const [adjConfirmOpen, setAdjConfirmOpen] = useState(false);
  const [adjustFieldErrors, setAdjustFieldErrors] = useState<StockAdjustmentFieldErrors>({});
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState("");
  const [actionSuccess, setActionSuccess] = useState("");
  const [actionSuccessLink, setActionSuccessLink] = useState<{ href: string; label: string } | null>(null);
  const [showWarehouseManager, setShowWarehouseManager] = useState(false);
  const [editingWarehouse, setEditingWarehouse] = useState<any | null>(null);
  const [warehouseForm, setWarehouseForm] = useState({ name_ar: "", address: "", is_scrap_yard: false });
  const [warehouseBusy, setWarehouseBusy] = useState(false);
  const [warehouseError, setWarehouseError] = useState("");
  const [warehouseSuccess, setWarehouseSuccess] = useState("");

  const loadInventory = async (silent = true) => {
    if (!silent) setLoading(true);
    const supabase = createClient();

    const { data: { user } } = await supabase.auth.getUser();
    const [{ data: allWhs }, { data: prods }, { data: units }, { data: balances }, { data: resData }, { data: szs }, { data: sizeMovs }, { data: whAccessRows, error: whAccessError }, { data: profileRow }] =
      await Promise.all([
        supabase.from("warehouses").select("*").order("name_ar"),
        supabase.from("products").select("*").eq("is_active", true).order("name_ar"),
        supabase.from("units").select("id,code,name_ar"),
        supabase.from("stock_balances").select("warehouse_id,product_id,balance"),
        supabase
          .from("reservations")
          .select("warehouse_id, status, reservation_lines(product_id, base_quantity, fulfilled_base_qty)")
          .in("status", ["RESERVED", "PARTIAL_DELIVERY"]),
        supabase.from("product_sizes").select("id,product_id,size_label,stock_qty,is_active").eq("is_active", true).order("sort_order").order("size_label"),
        supabase.from("stock_movements").select("warehouse_id,product_id,product_size_id,quantity").not("product_size_id", "is", null),
        user
          ? supabase.from("user_warehouse_access").select("warehouse_id").eq("user_id", user.id)
          : Promise.resolve({ data: [] as any[], error: null }),
        user
          ? supabase.from("profiles").select("role_code").eq("id", user.id).maybeSingle()
          : Promise.resolve({ data: null as any }),
      ]);

    const roleUpper = String(profileRow?.role_code || userAccess?.roleCode || "").toUpperCase();
    const isGlobalRole = roleUpper === "ADMIN" || roleUpper === "GENERAL_MANAGER";
    setIsScopedUser(!isGlobalRole);
    const assignedWhIds = new Set((whAccessRows || []).map((r: any) => r.warehouse_id));
    // stock_balances RLS already restricts rows to warehouses the user can VIEW via user_can_access_warehouse()
    const balanceWhIds = new Set((balances || []).map((b: any) => b.warehouse_id).filter(Boolean));
    const effectiveWhIds = assignedWhIds.size > 0
      ? assignedWhIds
      : (whAccessError || balanceWhIds.size > 0 ? balanceWhIds : assignedWhIds);

    const accessScopedAllWhs = !isGlobalRole
      ? (allWhs || []).filter((w: any) => effectiveWhIds.has(w.id))
      : (allWhs || []);
    setNoAssignedWarehouse(!isGlobalRole && accessScopedAllWhs.length === 0);

    const branchScopedAllWhs = activeBranchId && accessScopedAllWhs.some((w: any) => Boolean(w.branch_id))
      ? accessScopedAllWhs.filter((w: any) => w.branch_id === activeBranchId)
      : accessScopedAllWhs;
    const whs = branchScopedAllWhs.filter((warehouse: any) => warehouse.is_active);
    setAllWarehouses(branchScopedAllWhs);
    setWarehouses(whs);
    setProducts(prods || []);
    setUnitsList(units || []);
    setProductSizes(szs || []);
    setRawBalances(balances || []);
    setRawReservations(resData || []);
    if (whs?.[0]) {
      setTrSourceWh((prev) => (whs.some((w: any) => w.id === prev) ? prev : whs[0].id));
    } else {
      setTrSourceWh("");
    }
    if (whs?.[1]) setTrTargetWh((prev) => (whs.some((w: any) => w.id === prev) ? prev : whs[1].id));
    else setTrTargetWh("");
    if (prods?.[0]) {
      setTrProduct((prev) => prev || prods[0].id);
    }

    const unitMap = new Map((units || []).map((u: any) => [u.id, u]));
    const whMap = new Map((whs || []).map((w: any) => [w.id, w.name_ar]));
    const physicalMap = new Map<string, number>();
    (balances || []).forEach((m: any) => {
      const k = `${m.warehouse_id}::${m.product_id}`;
      physicalMap.set(k, Number(m.balance || 0));
    });

    const sizeWhMap = new Map<string, Map<string, number>>();
    const totalSizedInProdWh = new Map<string, number>();
    (sizeMovs || []).forEach((m: any) => {
      if (!m.product_size_id || !whMap.has(m.warehouse_id)) return;
      if (!sizeWhMap.has(m.product_size_id)) sizeWhMap.set(m.product_size_id, new Map());
      const wm = sizeWhMap.get(m.product_size_id)!;
      const q = Number(m.quantity || 0);
      wm.set(m.warehouse_id, (wm.get(m.warehouse_id) || 0) + q);
      const pwKey = `${m.warehouse_id}::${m.product_id}`;
      totalSizedInProdWh.set(pwKey, (totalSizedInProdWh.get(pwKey) || 0) + q);
    });

    const compiledSizes: typeof sizeRows = [];
    const productsWithSizes = new Set((szs || []).map((sz: any) => sz.product_id));

    (szs || []).forEach((sz: any) => {
      const prod = (prods || []).find((p: any) => p.id === sz.product_id);
      if (!prod) return;
      const u = unitMap.get(prod.base_unit_id);
      const wm = sizeWhMap.get(sz.id) || new Map<string, number>();
      const breakdown = Array.from(wm.entries())
        .map(([wid, qty]) => ({ warehouseId: wid, warehouseName: whMap.get(wid) || "مخزن", qty: Number(qty.toFixed(3)) }))
        .filter((b) => b.qty !== 0);
      const reconciledTotal = Number(breakdown.reduce((s, b) => s + b.qty, 0).toFixed(3));
      if (whs.length === 0) return;
      const prodBelongsToScope =
        breakdown.length > 0 ||
        Boolean(prod.default_warehouse_id && whMap.has(prod.default_warehouse_id));
      if (!isGlobalRole && !prodBelongsToScope) return;
      compiledSizes.push({
        productId: prod.id,
        productName: prod.name_ar,
        productCode: prod.code,
        sizeId: sz.id,
        sizeLabel: sz.size_label,
        unitLabel: formatUnitLabel(u?.code || "", u?.name_ar || "وحدة"),
        totalStockQty: reconciledTotal,
        warehouseBreakdown: breakdown,
      });
    });

    // Add per-warehouse unallocated balance rows so sum of sizes + unallocated ALWAYS reconciles with stock_balances
    productsWithSizes.forEach((productId) => {
      const prod = (prods || []).find((p: any) => p.id === productId);
      if (!prod) return;
      const u = unitMap.get(prod.base_unit_id);
      const unallocatedBreakdown = (whs || [])
        .map((w: any) => {
          const whBal = physicalMap.get(`${w.id}::${prod.id}`) || 0;
          const sizedInWh = totalSizedInProdWh.get(`${w.id}::${prod.id}`) || 0;
          const diff = Number((whBal - sizedInWh).toFixed(3));
          return { warehouseId: w.id, warehouseName: w.name_ar, qty: diff };
        })
        .filter((b) => b.qty !== 0);
      if (unallocatedBreakdown.length > 0) {
        compiledSizes.push({
          productId: prod.id,
          productName: prod.name_ar,
          productCode: prod.code,
          sizeId: `${prod.id}::unallocated`,
          sizeLabel: "بدون مقاس",
          unitLabel: formatUnitLabel(u?.code || "", u?.name_ar || "وحدة"),
          totalStockQty: Number(unallocatedBreakdown.reduce((s, b) => s + b.qty, 0).toFixed(3)),
          warehouseBreakdown: unallocatedBreakdown,
        });
      }
    });
    setSizeRows(compiledSizes);

    // Aggregate physical movements per (warehouse_id, product_id)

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

  useRealtimeRefresh(
    ["warehouses", "products", "units", "stock_movements", "stock_balances", "reservations", "reservation_lines"],
    () => loadInventory(true),
    () => !showTransfer && !showAdjust && !busy
  );

  useEffect(() => {
    setSelectedWh("ALL");
    void loadInventory();
  }, [activeBranchId, userAccess?.roleCode]);

  const whFilteredRows = rows.filter((r) => selectedWh === "ALL" || r.warehouseId === selectedWh);
  const filtered = whFilteredRows.filter((r) => {
    const matchesSearch =
      !searchQuery.trim() ||
      r.productName.toLowerCase().includes(searchQuery.toLowerCase()) ||
      r.productCode.toLowerCase().includes(searchQuery.toLowerCase());
    return matchesSearch;
  });

  const visibleSizeRows = selectedWh === "ALL"
    ? sizeRows
    : sizeRows
        .map((row) => {
          const breakdown = row.warehouseBreakdown.filter((b) => b.warehouseId === selectedWh);
          return {
            ...row,
            warehouseBreakdown: breakdown,
            totalStockQty: Number(breakdown.reduce((s, b) => s + b.qty, 0).toFixed(3)),
          };
        })
        .filter((row) => row.warehouseBreakdown.length > 0);

  const totalValuation = whFilteredRows.reduce((s, r) => s + Math.max(0, r.physicalQty) * r.replacementCost, 0);
  const totalReservedItems = whFilteredRows.filter((r) => r.reservedQty > 0).length;
  const lowStockCount = whsCountForLowStock();
  function whsCountForLowStock() {
    if (warehouses.length === 0) return 0;
    return computeLowStockAlerts({
      products,
      warehouses: allWarehouses,
      balances: rawBalances,
      reservations: rawReservations,
      branchId: activeBranchId,
      warehouseId: selectedWh,
      scopedToWarehouse: isScopedUser || selectedWh !== "ALL",
    }).length;
  }
  const visibleWarehouseCount = selectedWh === "ALL" ? warehouses.length : warehouses.some((w) => w.id === selectedWh) ? 1 : 0;

  const getProductUnitInfo = (productId: string) => {
    const prod = products.find((p) => p.id === productId);
    const unit = prod ? unitsList.find((u) => u.id === prod.base_unit_id) : null;
    const unitCode = unit?.code || "";
    const bagWeightKg = prod?.bag_weight_kg ? Number(prod.bag_weight_kg) : null;
    return {
      prod,
      unitName: unit?.name_ar || "وحدة",
      unitCode,
      bagWeightKg,
      kgPerBaseUnit: unitCode === "TON" ? 1000 : unitCode === "BAG" && bagWeightKg && bagWeightKg > 0 ? bagWeightKg : null,
    };
  };

  return (
    <AppShell title="المخزون والساحات والرصيد المحجوز" breadcrumb="المخزون والجرد">
      <div className="space-y-6">
        {actionError && <div role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-bold text-rose-800">{actionError}</div>}
        {actionSuccess && (
          <div role="status" aria-live="polite" className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-bold text-emerald-800">
            <span>{actionSuccess}</span>
            {actionSuccessLink && (
              <Link href={actionSuccessLink.href} className="underline text-emerald-950">
                {actionSuccessLink.label}
              </Link>
            )}
          </div>
        )}
        {!loading && noAssignedWarehouse && (
          <div role="alert" className="rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm font-bold text-amber-900">
            لا يوجد مخزن مخصص لحسابك حالياً. يرجى التواصل مع مالك النظام لإسناد مخزن لك.
          </div>
        )}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="min-w-0">
            <h1 className="flex items-start gap-2 text-lg font-extrabold leading-snug md:text-2xl">
              <Boxes className="mt-0.5 h-5 w-5 shrink-0 text-brand md:h-6 md:w-6" />
              <span className="break-words">أرصدة المخازن والساحات</span>
            </h1>
          </div>
          <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row">
            {canManageWarehouses && <Button className="w-full sm:w-auto" variant="outline" onClick={() => { setWarehouseError(""); setWarehouseSuccess(""); setShowWarehouseManager(true); }}>
              <Boxes className="w-4 h-4" />
              <span>إدارة المخازن</span>
            </Button>}
            {canTransferStock && <Button className="w-full sm:w-auto" variant="secondary" onClick={() => { setTransferError(""); setTrQty(1); setTrReason(""); setTrSizeId(""); setShowTransfer(true); }}>
              <ArrowRightLeft className="w-4 h-4" />
              <span>تحويل بين المخازن / للتوالف</span>
            </Button>}
            {canAdjustStock && <Button className="w-full sm:w-auto" variant="default" onClick={() => { setActionError(""); setActionSuccess(""); setActionSuccessLink(null); setAdjustFieldErrors({}); setAdjWh(""); setAdjProduct(""); setAdjType("ADD"); setAdjQty(""); setAdjReason(""); setAdjSizeId(""); setAdjConfirmOpen(false); setShowAdjust(true); }}>
              <SlidersHorizontal className="w-4 h-4" />
              <span>تسوية جردية</span>
            </Button>}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
          <StatCard title="القيمة التقديرية للمخزون" value={formatCurrency(totalValuation)} icon={<ShieldCheck className="w-5 h-5 text-brand" />} onClick={() => setViewMode("WAREHOUSES")} />
          <StatCard title="أصناف بها حجوزات مفتوحة" value={totalReservedItems} subtitle="غير مخصومة من الفعلي" icon={<BookmarkCheck className="w-5 h-5 text-blue-600" />} href="/reservations" />
          <StatCard title="تنبيهات حد الطلب" value={lowStockCount} icon={<AlertTriangle className="w-5 h-5 text-amber-600" />} onClick={() => setViewMode("WAREHOUSES")} />
          <StatCard title="عدد المخازن والساحات" value={visibleWarehouseCount} icon={<Boxes className="w-5 h-5 text-emerald-600" />} onClick={() => canManageWarehouses && setShowWarehouseManager(true)} />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setViewMode("WAREHOUSES")}
            className={`px-3.5 py-2 rounded-lg text-xs font-extrabold border ${viewMode === "WAREHOUSES" ? "bg-brand text-white border-brand" : "bg-surface border-border text-muted"}`}
          >
            أرصدة المخازن ({filtered.length})
          </button>
          <button
            type="button"
            onClick={() => setViewMode("SIZES")}
            className={`px-3.5 py-2 rounded-lg text-xs font-extrabold border ${viewMode === "SIZES" ? "bg-nav text-white border-nav" : "bg-surface border-border text-muted"}`}
          >
            أرصدة المقاسات التفصيلية ({visibleSizeRows.length})
          </button>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex max-w-full flex-nowrap gap-1.5 overflow-x-auto py-1">
            <button
              onClick={() => { setSelectedWh("ALL"); setVisibleStockCount(12); }}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold border ${
                selectedWh === "ALL" ? "bg-brand text-white border-brand" : "bg-surface border-border text-muted"
              }`}
            >
              كل المخازن
            </button>
            {warehouses.map((w) => (
              <button
                key={w.id}
                onClick={() => { setSelectedWh(w.id); setVisibleStockCount(12); }}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold border ${
                  selectedWh === w.id ? "bg-nav text-white border-nav" : "bg-surface border-border text-muted"
                }`}
              >
                {w.is_scrap_yard ? "⚠️ " : ""}
                {w.name_ar}
              </button>
            ))}
          </div>

          <div className="relative w-full sm:w-72">
            <Search className="w-4 h-4 text-muted absolute right-3 top-2.5" />
            <input
              type="text"
              placeholder="بحث باسم الصنف أو الكود..."
              value={searchQuery}
              onChange={(e) => { setSearchQuery(e.target.value); setVisibleStockCount(12); }}
              className="w-full h-9 pr-9 pl-3 bg-surface border border-border rounded-element text-xs"
            />
          </div>
        </div>

        <div className="space-y-3 md:hidden">
          {loading ? (
            <p className="rounded-card border border-border bg-surface p-8 text-center text-muted">جاري حساب الأرصدة...</p>
          ) : filtered.length === 0 ? (
            <p className="rounded-card border border-border bg-surface p-8 text-center text-muted">لا توجد أرصدة مخزنية في هذا العرض</p>
          ) : filtered.slice(0, visibleStockCount).map((row) => {
            const bagsInTons = row.unitCode === "BAG" && row.bagWeightKg
              ? Number(((row.physicalQty * row.bagWeightKg) / 1000).toFixed(2))
              : null;
            return (
              <article key={`${row.warehouseId}-${row.productId}`} className="rounded-card border border-border bg-surface p-4 shadow-card">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <h2 className="break-words text-sm font-extrabold leading-snug">{row.productName}</h2>
                    <p className="mt-0.5 break-all text-[10px] text-muted">{row.productCode}</p>
                  </div>
                  {row.isScrapYard && <span className="shrink-0 rounded bg-amber-50 px-2 py-1 text-[10px] font-bold text-amber-700">توالف</span>}
                </div>
                <p className={`mt-2 text-xs ${row.isScrapYard ? "font-bold text-amber-700" : "text-muted"}`}>{row.warehouseName}</p>
                <div className="mt-3 grid grid-cols-3 gap-2 rounded-lg bg-[#f8fafc] p-3 text-center">
                  <div className="min-w-0">
                    <span className="block text-[10px] text-muted">فعلي</span>
                    <strong className="mt-1 block break-words text-xs">{row.physicalQty} {formatUnitLabel(row.unitCode, row.unitName)}</strong>
                    {bagsInTons !== null && <span className="block text-[9px] text-muted">{bagsInTons} طن</span>}
                  </div>
                  <div className="min-w-0 border-x border-border px-1">
                    <span className="block text-[10px] text-muted">محجوز</span>
                    <strong className="mt-1 block break-words text-xs text-blue-700">{row.reservedQty} {formatUnitLabel(row.unitCode, row.unitName)}</strong>
                  </div>
                  <div className="min-w-0">
                    <span className="block text-[10px] text-muted">متاح</span>
                    <strong className={`mt-1 block break-words text-xs ${row.minReorder > 0 && row.availableFreeQty <= row.minReorder ? "text-rose-700" : "text-emerald-700"}`}>
                      {row.availableFreeQty} {formatUnitLabel(row.unitCode, row.unitName)}
                    </strong>
                  </div>
                </div>
                <div className="mt-3 flex items-center justify-between gap-2 border-t border-border pt-3 text-xs">
                  <span className="text-muted">تقييم التكلفة</span>
                  <strong>{formatCurrency(Math.max(0, row.physicalQty) * row.replacementCost)}</strong>
                </div>
              </article>
            );
          })}
          {!loading && filtered.length > visibleStockCount && (
            <Button
              type="button"
              variant="outline"
              className="w-full"
              onClick={() => setVisibleStockCount((count) => count + 12)}
            >
              عرض {Math.min(12, filtered.length - visibleStockCount)} صنف إضافي
            </Button>
          )}
        </div>

        <div className="hidden rounded-card border border-border bg-surface shadow-card md:block md:overflow-x-auto">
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
                      {r.physicalQty} {formatUnitLabel(r.unitCode, r.unitName)}
                      {r.unitCode === "TON" && (
                        <span className="block text-[10px] text-muted">({tonsToKg(r.physicalQty)} كجم)</span>
                      )}
                      {r.unitCode === "KG" && (
                        <span className="block text-[10px] text-muted">({kgToTons(r.physicalQty)} طن)</span>
                      )}
                      {bagsInTons !== null && (
                        <span className="block text-[10px] text-muted">({bagsInTons} طن / {tonsToKg(bagsInTons)} كجم)</span>
                      )}
                    </td>
                    <td className="p-3.5 text-center font-bold text-blue-600">
                      {r.reservedQty > 0 ? `${r.reservedQty} ${formatUnitLabel(r.unitCode, r.unitName)}` : "0"}
                    </td>
                    <td className="p-3.5 text-center">
                      <span
                        className={`px-2.5 py-1 rounded-full font-black ${
                          r.minReorder > 0 && r.availableFreeQty <= r.minReorder ? "bg-rose-50 text-rose-700" : "bg-emerald-50 text-emerald-700"
                        }`}
                      >
                        {r.availableFreeQty} {formatUnitLabel(r.unitCode, r.unitName)}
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

        {viewMode === "SIZES" && (
          <div className="rounded-card border border-border bg-surface shadow-card overflow-x-auto">
            <table className="w-full text-right text-xs">
              <thead className="bg-[#f8fafc] border-b border-border text-muted">
                <tr>
                  <th className="p-3.5 font-extrabold">الصنف</th>
                  <th className="p-3.5 font-extrabold">المقاس</th>
                  <th className="p-3.5 font-extrabold text-center">إجمالي رصيد المقاس</th>
                  <th className="p-3.5 font-extrabold">توزيع المخازن المسجل بالمقاس</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/70">
                {visibleSizeRows.filter((sr) => {
                  const q = searchQuery.trim().toLowerCase();
                  return !q || sr.productName.toLowerCase().includes(q) || sr.productCode.toLowerCase().includes(q) || sr.sizeLabel.toLowerCase().includes(q);
                }).map((sr) => {
                  const displayedBreakdown = sr.warehouseBreakdown;
                  const displayedTotal = sr.totalStockQty;
                  return (
                  <tr key={sr.sizeId} className="hover:bg-[#fafbfd]">
                    <td className="p-3.5 font-bold">
                      {sr.productName}
                      <span className="block text-[10px] text-muted">{sr.productCode}</span>
                    </td>
                    <td className="p-3.5 font-extrabold text-brand-dark">{sr.sizeLabel}</td>
                    <td className="p-3.5 text-center font-black">{displayedTotal} {sr.unitLabel}</td>
                    <td className="p-3.5">
                      {displayedBreakdown.length === 0 ? (
                        <span className="text-muted">غير موزّع بحركات مخزنية محددة المقاس بعد</span>
                      ) : (
                        <div className="flex flex-wrap gap-1.5">
                          {displayedBreakdown.map((b) => (
                            <span key={b.warehouseId} className="rounded-md border border-border bg-gray-50 px-2 py-0.5 font-bold">
                              {b.warehouseName}: {b.qty} {sr.unitLabel}
                            </span>
                          ))}
                        </div>
                      )}
                    </td>
                  </tr>
                  );
                })}
                {visibleSizeRows.length === 0 && (
                  <tr><td colSpan={4} className="p-8 text-center text-muted">لا توجد مقاسات مسجلة للأصناف في النطاق المحدد.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {showWarehouseManager && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <section role="dialog" aria-modal="true" aria-labelledby="warehouse-manager-title" className="flex max-h-[92vh] w-full max-w-3xl flex-col overflow-hidden rounded-xl bg-white shadow-xl">
            <div className="flex items-center justify-between border-b p-4">
              <div>
                <h2 id="warehouse-manager-title" className="font-extrabold text-lg">إدارة المخازن والساحات</h2>
                <p className="mt-1 text-xs text-muted">الإيقاف يؤرشف المخزن ويحفظ الحركات والسجلات السابقة.</p>
              </div>
              <button type="button" title="إغلاق" onClick={() => setShowWarehouseManager(false)} className="rounded p-1 hover:bg-gray-100"><X className="h-5 w-5" /></button>
            </div>

            <div className="overflow-y-auto p-4">
              <form
                noValidate
                className="mb-5 space-y-3 rounded-lg border border-border p-3"
                onSubmit={async (event) => {
                  event.preventDefault();
                  setWarehouseError("");
                  setWarehouseSuccess("");
                  if (warehouseForm.name_ar.trim().length < 2) {
                    setWarehouseError("اسم المخزن مطلوب (حرفان على الأقل).");
                    return;
                  }
                  setWarehouseBusy(true);
                  try {
                    const res = await saveWarehouseAction({ ...warehouseForm, id: editingWarehouse?.id });
                    if (!res.success) {
                      setWarehouseError(res.message);
                      return;
                    }
                    setEditingWarehouse(null);
                    setWarehouseForm({ name_ar: "", address: "", is_scrap_yard: false });
                    setWarehouseSuccess(res.message || "تم حفظ بيانات المخزن بنجاح.");
                    setActionSuccess(res.message || "تم حفظ بيانات المخزن بنجاح.");
                    await loadInventory();
                  } catch (error: any) {
                    setWarehouseError(error?.message || "تعذر حفظ المخزن");
                  } finally {
                    setWarehouseBusy(false);
                  }
                }}
              >
                <h3 className="font-bold">{editingWarehouse ? "تعديل بيانات المخزن" : "إضافة مخزن جديد"}</h3>
                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="text-xs font-bold">اسم المخزن *
                    <input
                      required
                      minLength={2}
                      maxLength={100}
                      value={warehouseForm.name_ar}
                      onChange={(event) => {
                        setWarehouseForm({ ...warehouseForm, name_ar: event.target.value });
                        if (warehouseError) setWarehouseError("");
                      }}
                      aria-invalid={!!warehouseError && warehouseForm.name_ar.trim().length < 2}
                      className={`mt-1 h-9 w-full rounded-lg border px-3 font-normal ${warehouseError && warehouseForm.name_ar.trim().length < 2 ? "border-rose-500 bg-rose-50/40" : "border-border"}`}
                    />
                    {warehouseError && warehouseForm.name_ar.trim().length < 2 && (
                      <span className="mt-1 block text-[11px] font-bold text-rose-700">{warehouseError}</span>
                    )}
                  </label>
                </div>
                <label className="block text-xs font-bold">العنوان
                  <input maxLength={500} value={warehouseForm.address} onChange={(event) => setWarehouseForm({ ...warehouseForm, address: event.target.value })} className="mt-1 h-9 w-full rounded-lg border border-border px-3 font-normal" />
                </label>
                <label className="flex items-center gap-2 text-xs font-bold">
                  <input type="checkbox" checked={warehouseForm.is_scrap_yard} onChange={(event) => setWarehouseForm({ ...warehouseForm, is_scrap_yard: event.target.checked })} />
                  هذا المخزن ساحة توالف
                </label>
                {warehouseError && <p role="alert" className="text-xs font-bold text-red-600">{warehouseError}</p>}
                {warehouseSuccess && <p role="status" className="text-xs font-bold text-emerald-700">{warehouseSuccess}</p>}
                <div className="flex justify-end gap-2">
                  {editingWarehouse && <Button type="button" variant="outline" onClick={() => { setEditingWarehouse(null); setWarehouseForm({ name_ar: "", address: "", is_scrap_yard: false }); }}>إلغاء التعديل</Button>}
                  <Button type="submit" disabled={warehouseBusy}>
                    {editingWarehouse ? <Pencil className="h-4 w-4" /> : <Plus className="h-4 w-4" />}
                    <span>{warehouseBusy ? "جاري الحفظ..." : editingWarehouse ? "حفظ التعديلات" : "إضافة المخزن"}</span>
                  </Button>
                </div>
              </form>

              <div className="overflow-x-auto rounded-lg border border-border">
                <table className="w-full text-right text-xs">
                  <thead className="bg-gray-50 text-muted"><tr><th className="p-3">المخزن</th><th className="p-3">النوع</th><th className="p-3">الحالة</th><th className="p-3 text-center">إجراءات</th></tr></thead>
                  <tbody className="divide-y divide-border">
                    {allWarehouses.map((warehouse) => (
                      <tr key={warehouse.id}>
                        <td className="p-3 font-bold">{warehouse.name_ar}<span className="mt-1 block text-[10px] font-normal text-muted">{warehouse.code}</span></td>
                        <td className="p-3">{warehouse.is_scrap_yard ? "ساحة توالف" : "مخزن"}</td>
                        <td className="p-3"><span className={warehouse.is_active ? "font-bold text-emerald-700" : "font-bold text-gray-500"}>{warehouse.is_active ? "نشط" : "مؤرشف"}</span></td>
                        <td className="p-3"><div className="flex justify-center gap-1">
                          <button type="button" title="تعديل" onClick={() => { setEditingWarehouse(warehouse); setWarehouseForm({ name_ar: warehouse.name_ar, address: warehouse.address || "", is_scrap_yard: warehouse.is_scrap_yard }); setWarehouseError(""); }} className="rounded p-2 text-blue-700 hover:bg-blue-50"><Pencil className="h-4 w-4" /></button>
                          <button
                            type="button"
                            title={warehouse.is_active ? "حذف / أرشفة" : "إعادة تفعيل"}
                            disabled={warehouseBusy}
                            onClick={async () => {
                              if (warehouse.is_active) {
                                const whRows = rows.filter((r) => r.warehouseId === warehouse.id && r.physicalQty !== 0);
                                const itemCount = whRows.length;
                                const totalWhValue = whRows.reduce((s, r) => s + Math.max(0, r.physicalQty) * r.replacementCost, 0);
                                if (itemCount > 0) {
                                  const firstMsg = `تحذير: المخزن «${warehouse.name_ar}» يحتوي على ${itemCount} صنف بإجمالي قيمة ${formatCurrency(totalWhValue)}.\nسيبقى المخزون مرتبطاً بهذا المخزن المؤرشف ولن يظهر في البيع/الاستلام حتى يتم تحويله لمخزن نشط أو إعادة تفعيل المخزن.\n\nهل تريد المتابعة؟`;
                                  if (!window.confirm(firstMsg)) return;
                                  const secondMsg = `تأكيد نهائي لأرشفة «${warehouse.name_ar}»:\nالمخزون الحالي (${itemCount} صنف — ${formatCurrency(totalWhValue)}) سيظل محفوظاً داخل المخزن المؤرشف ويمكنك إعادة تفعيله لاحقاً. هل تؤكد الأرشفة؟`;
                                  if (!window.confirm(secondMsg)) return;
                                } else {
                                  if (!window.confirm(`سيتم حذف «${warehouse.name_ar}» من المخازن المستخدمة وأرشفته مع الاحتفاظ بسجلاته. يمكنك إعادة تفعيله لاحقًا. متابعة؟`)) return;
                                }
                              } else {
                                if (!window.confirm(`إعادة تفعيل المخزن «${warehouse.name_ar}»؟`)) return;
                              }
                              setWarehouseBusy(true);
                              setWarehouseError("");
                              setWarehouseSuccess("");
                              try {
                                const res = await setWarehouseActiveAction(warehouse.id, !warehouse.is_active);
                                if (!res.success) {
                                  setWarehouseError(res.message);
                                  return;
                                }
                                setWarehouseSuccess(res.message || "تم تحديث حالة المخزن بنجاح.");
                                setActionSuccess(res.message || "تم تحديث حالة المخزن بنجاح.");
                                await loadInventory();
                              } catch (error: any) {
                                setWarehouseError(error?.message || "تعذر تحديث حالة المخزن");
                              } finally {
                                setWarehouseBusy(false);
                              }
                            }}
                            className={`rounded p-2 disabled:opacity-50 ${warehouse.is_active ? "text-red-700 hover:bg-red-50" : "text-emerald-700 hover:bg-emerald-50"}`}
                          >
                            {warehouse.is_active ? <Archive className="h-4 w-4" /> : <RotateCcw className="h-4 w-4" />}
                          </button>
                        </div></td>
                      </tr>
                    ))}
                    {allWarehouses.length === 0 && <tr><td colSpan={4} className="p-6 text-center text-muted">لا توجد مخازن مسجلة</td></tr>}
                  </tbody>
                </table>
              </div>
            </div>
          </section>
        </div>
      )}

      {/* Transfer Modal */}
      {showTransfer && (() => {
        const hideTest = isProductionRuntime();
        const selectableProducts = products.filter((p) => !hideTest || !isTestProductRecord({ name_ar: p.name_ar, code: p.code, barcode: p.barcode }));
        const trUnit = getProductUnitInfo(trProduct);
        const trProductSizes = productSizes.filter((s) => s.product_id === trProduct && (!hideTest || !isTestEntityName(s.size_label)));
        return (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setBusy(true);
              setTransferError("");
              setActionError("");
              setActionSuccess("");
              try {
                const result = await transferStockAction({
                  organization_id: organizationId,
                  source_warehouse_id: trSourceWh,
                  target_warehouse_id: trTargetWh,
                  product_id: trProduct,
                  product_size_id: trSizeId || null,
                  quantity: trQty,
                  reason: trReason,
                });
                if (!result.success) {
                  setTransferError(result.message);
                  return;
                }
                setShowTransfer(false);
                setTrQty(1);
                setTrReason("");
                setTrSizeId("");
                setActionSuccess(result.message || `تم التحويل بنجاح: ${result.baseQuantity} ${trUnit.unitName}. الرصيد بعد التحويل: المصدر ${result.sourceBalanceAfter}، الوجهة ${result.targetBalanceAfter}.`);
                await loadInventory();
              } catch (err: any) {
                setTransferError(err instanceof Error ? err.message : "تعذر تنفيذ التحويل المخزني.");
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
            {transferError && <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 font-bold text-rose-800">{transferError}</p>}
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
              <select value={trProduct} onChange={(e) => { setTrProduct(e.target.value); setTrSizeId(""); }} className="w-full h-9 px-2 border rounded-lg font-bold">
                {selectableProducts.map((p) => <option key={p.id} value={p.id}>{p.name_ar}</option>)}
              </select>
            </div>
            {trProductSizes.length > 0 && (
              <div>
                <label className="block font-bold mb-1">المقاس (اختياري)</label>
                <select value={trSizeId} onChange={(e) => setTrSizeId(e.target.value)} className="w-full h-9 px-2 border rounded-lg font-bold">
                  <option value="">بدون تحديد مقاس</option>
                  {trProductSizes.map((s) => <option key={s.id} value={s.id}>{s.size_label} (الرصيد: {Number(s.stock_qty || 0)})</option>)}
                </select>
              </div>
            )}
            <div>
              <label className="block font-bold mb-1">
                الكمية المحولة ({trUnit.unitName}{trUnit.kgPerBaseUnit ? ` / كجم — المعامل ${trUnit.kgPerBaseUnit} كجم` : ""})
              </label>
              <div className={trUnit.kgPerBaseUnit ? "grid grid-cols-2 gap-2" : ""}>
                <NumericInput step="0.001" required placeholder={`بالـ ${trUnit.unitName}`} value={trQty} onChange={(e) => setTrQty(Number(e.target.value))} className="w-full h-9 px-2 border rounded-lg font-bold" />
                {trUnit.kgPerBaseUnit && (
                  <NumericInput
                    step="1"
                    placeholder="بالكيلو (كجم)"
                    value={Number((trQty * trUnit.kgPerBaseUnit).toFixed(2))}
                    onChange={(e) => setTrQty(Number((Number(e.target.value) / trUnit.kgPerBaseUnit!).toFixed(3)))}
                    className="w-full h-9 px-2 border rounded-lg font-bold text-brand-dark"
                  />
                )}
              </div>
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
        );
      })()}

      {/* Adjust Modal */}
      {showAdjust && (() => {
        const hideTest = isProductionRuntime();
        const selectableProducts = products.filter((p) => !hideTest || !isTestProductRecord({ name_ar: p.name_ar, code: p.code, barcode: p.barcode }));
        const adjUnit = getProductUnitInfo(adjProduct);
        const adjProductSizes = productSizes.filter((s) => s.product_id === adjProduct && (!hideTest || !isTestEntityName(s.size_label)));
        const parsedQty = Number(adjQty);
        const currentBal = adjWh && adjProduct
          ? Number(rawBalances.find((b: any) => b.warehouse_id === adjWh && b.product_id === adjProduct)?.balance || 0)
          : 0;
        const unitCost = Number(adjUnit.prod?.replacement_cost || 0);
        const afterBal = Number((adjType === "ADD" ? currentBal + (Number.isFinite(parsedQty) ? parsedQty : 0) : currentBal - (Number.isFinite(parsedQty) ? parsedQty : 0)).toFixed(3));
        const selectedWhName = warehouses.find((w) => w.id === adjWh)?.name_ar || "";
        const selectedProdName = products.find((p) => p.id === adjProduct)?.name_ar || "";

        const handleValidateOrSubmit = async (e: React.FormEvent) => {
          e.preventDefault();
          setActionError("");
          setActionSuccess("");
          setActionSuccessLink(null);
          const nextErrors: StockAdjustmentFieldErrors = {};
          const focusOrder: Array<{ key: keyof StockAdjustmentFieldErrors; id: string }> = [
            { key: "warehouse_id", id: "adjust-stock-warehouse" },
            { key: "product_id", id: "adjust-stock-product" },
            { key: "quantity", id: "adjust-stock-quantity" },
            { key: "reason", id: "adjust-stock-reason" },
          ];
          if (!adjWh) nextErrors.warehouse_id = "اختر المخزن أولاً.";
          if (!adjProduct) nextErrors.product_id = "اختر الصنف أولاً.";
          if (!adjQty || !Number.isFinite(parsedQty) || parsedQty <= 0) nextErrors.quantity = "أدخل الكمية (أكبر من الصفر).";
          if (adjReason.trim().length < 3) nextErrors.reason = "اكتب سبب التسوية (3 أحرف على الأقل).";
          if (Object.keys(nextErrors).length > 0) {
            setAdjustFieldErrors(nextErrors);
            const firstInvalid = focusOrder.find((f) => nextErrors[f.key]);
            setActionError(firstInvalid ? nextErrors[firstInvalid.key] || "يرجى استكمال الحقول المطلوبة." : "يرجى استكمال الحقول المطلوبة.");
            if (firstInvalid) {
              window.setTimeout(() => document.getElementById(firstInvalid.id)?.focus(), 10);
            }
            return;
          }
          setAdjustFieldErrors({});

          if (!adjConfirmOpen) {
            setAdjConfirmOpen(true);
            return;
          }

          setBusy(true);
          try {
            const result = await createStockAdjustmentAction({
              organization_id: organizationId,
              warehouse_id: adjWh,
              product_id: adjProduct,
              product_size_id: adjSizeId || null,
              adjustment_type: adjType,
              quantity: parsedQty,
              reason: adjReason.trim(),
            });
            if (!result.success) {
              setActionError(result.message);
              setAdjustFieldErrors(result.fieldErrors || {});
              setAdjConfirmOpen(false);
              return;
            }
            const beforeVal = Math.max(0, currentBal) * unitCost;
            const afterVal = Math.max(0, result.balanceAfter) * unitCost;
            const richSummary = `تم ترحيل تسوية جردية على ${selectedProdName} (${selectedWhName}): ${currentBal} ← ${result.balanceAfter} ${adjUnit.unitName}، القيمة ${formatCurrency(beforeVal)} ← ${formatCurrency(afterVal)}.`;
            setShowAdjust(false);
            setAdjConfirmOpen(false);
            setAdjWh("");
            setAdjProduct("");
            setAdjQty("");
            setAdjReason("");
            setAdjSizeId("");
            setActionSuccess(richSummary);
            setActionSuccessLink({ href: "/activity", label: "عرض الحركة في سجل النشاط ←" });
            await loadInventory();
          } catch (err) {
            setActionError(err instanceof Error && /[\u0600-\u06FF]/.test(err.message)
              ? err.message
              : "تعذر تنفيذ التسوية الجردية؛ لم يتم تأكيد حفظها.");
            setAdjConfirmOpen(false);
          } finally {
            setBusy(false);
          }
        };

        return (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <form
            noValidate
            onSubmit={handleValidateOrSubmit}
            className="bg-white rounded-2xl p-6 max-w-md w-full space-y-3 text-xs"
          >
            <div className="flex justify-between items-center border-b pb-2">
              <h3 className="font-extrabold text-base">تسوية جردية (زيادة أو عجز)</h3>
              <button type="button" onClick={() => { setShowAdjust(false); setAdjConfirmOpen(false); }}><X className="w-5 h-5" /></button>
            </div>
            {actionError && <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 font-bold text-rose-800">{actionError}</p>}
            <div>
              <label htmlFor="adjust-stock-warehouse" className="block font-bold mb-1">المخزن *</label>
              <select
                id="adjust-stock-warehouse"
                value={adjWh}
                onChange={(e) => { setAdjWh(e.target.value); setAdjConfirmOpen(false); if (adjustFieldErrors.warehouse_id) setAdjustFieldErrors((prev) => ({ ...prev, warehouse_id: undefined })); }}
                aria-invalid={!!adjustFieldErrors.warehouse_id}
                aria-describedby={adjustFieldErrors.warehouse_id ? "adjust-stock-warehouse-error" : undefined}
                className={`w-full h-9 px-2 border rounded-lg font-bold ${adjustFieldErrors.warehouse_id ? "border-rose-500 bg-rose-50/40" : ""}`}
              >
                <option value="">اختر المخزن...</option>
                {warehouses.map((w) => <option key={w.id} value={w.id}>{w.name_ar}</option>)}
              </select>
              {adjustFieldErrors.warehouse_id && <p id="adjust-stock-warehouse-error" className="mt-1 font-bold text-rose-700">{adjustFieldErrors.warehouse_id}</p>}
            </div>
            <div>
              <label htmlFor="adjust-stock-product" className="block font-bold mb-1">الصنف *</label>
              <select
                id="adjust-stock-product"
                value={adjProduct}
                onChange={(e) => { setAdjProduct(e.target.value); setAdjSizeId(""); setAdjConfirmOpen(false); if (adjustFieldErrors.product_id) setAdjustFieldErrors((prev) => ({ ...prev, product_id: undefined })); }}
                aria-invalid={!!adjustFieldErrors.product_id}
                aria-describedby={adjustFieldErrors.product_id ? "adjust-stock-product-error" : undefined}
                className={`w-full h-9 px-2 border rounded-lg font-bold ${adjustFieldErrors.product_id ? "border-rose-500 bg-rose-50/40" : ""}`}
              >
                <option value="">اختر الصنف...</option>
                {selectableProducts.map((p) => <option key={p.id} value={p.id}>{p.name_ar}</option>)}
              </select>
              {adjustFieldErrors.product_id && <p id="adjust-stock-product-error" className="mt-1 font-bold text-rose-700">{adjustFieldErrors.product_id}</p>}
            </div>
            {adjProduct && adjProductSizes.length > 0 && (
              <div>
                <label className="block font-bold mb-1">المقاس (اختياري)</label>
                <select value={adjSizeId} onChange={(e) => { setAdjSizeId(e.target.value); setAdjConfirmOpen(false); }} className="w-full h-9 px-2 border rounded-lg font-bold">
                  <option value="">بدون تحديد مقاس</option>
                  {adjProductSizes.map((s) => <option key={s.id} value={s.id}>{s.size_label}</option>)}
                </select>
              </div>
            )}
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label htmlFor="adjust-stock-type" className="block font-bold mb-1">النوع</label>
                <select id="adjust-stock-type" value={adjType} onChange={(e) => { setAdjType(e.target.value as any); setAdjConfirmOpen(false); }} aria-invalid={!!adjustFieldErrors.adjustment_type} aria-describedby={adjustFieldErrors.adjustment_type ? "adjust-stock-type-error" : undefined} className="w-full h-9 px-2 border rounded-lg font-bold">
                  <option value="ADD">إضافة رصيد (+)</option>
                  <option value="SUB">خصم عجز (-)</option>
                </select>
                {adjustFieldErrors.adjustment_type && <p id="adjust-stock-type-error" className="mt-1 text-rose-700">{adjustFieldErrors.adjustment_type}</p>}
              </div>
              <div>
                <label htmlFor="adjust-stock-quantity" className="block font-bold mb-1">
                  الكمية {adjProduct ? `(${adjUnit.unitName})` : ""} *
                </label>
                <div className={adjProduct && adjUnit.kgPerBaseUnit ? "grid grid-cols-2 gap-1.5" : ""}>
                  <NumericInput
                    id="adjust-stock-quantity"
                    step="0.001"
                    required
                    placeholder="أدخل الكمية"
                    value={adjQty}
                    onChange={(e) => { setAdjQty(e.target.value); setAdjConfirmOpen(false); if (adjustFieldErrors.quantity) setAdjustFieldErrors((prev) => ({ ...prev, quantity: undefined })); }}
                    aria-invalid={!!adjustFieldErrors.quantity}
                    aria-describedby={adjustFieldErrors.quantity ? "adjust-stock-quantity-error" : undefined}
                    className={`w-full h-9 px-2 border rounded-lg font-bold ${adjustFieldErrors.quantity ? "border-rose-500 bg-rose-50/40" : ""}`}
                  />
                  {adjProduct && adjUnit.kgPerBaseUnit && (
                    <NumericInput
                      step="1"
                      placeholder="كجم"
                      value={Number.isFinite(parsedQty) && parsedQty > 0 ? Number((parsedQty * adjUnit.kgPerBaseUnit).toFixed(2)) : ""}
                      onChange={(e) => {
                        const kg = Number(e.target.value);
                        setAdjQty(Number.isFinite(kg) && kg > 0 ? String(Number((kg / adjUnit.kgPerBaseUnit!).toFixed(3))) : "");
                        setAdjConfirmOpen(false);
                      }}
                      className="w-full h-9 px-2 border rounded-lg font-bold text-brand-dark"
                    />
                  )}
                </div>
                {adjustFieldErrors.quantity && <p id="adjust-stock-quantity-error" className="mt-1 font-bold text-rose-700">{adjustFieldErrors.quantity}</p>}
              </div>
            </div>
            <div>
              <label htmlFor="adjust-stock-reason" className="block font-bold mb-1">السبب *</label>
              <input
                id="adjust-stock-reason"
                required
                value={adjReason}
                onChange={(e) => {
                  setAdjReason(e.target.value);
                  setAdjConfirmOpen(false);
                  if (adjustFieldErrors.reason) setAdjustFieldErrors((prev) => ({ ...prev, reason: undefined }));
                }}
                aria-invalid={!!adjustFieldErrors.reason}
                aria-describedby={adjustFieldErrors.reason ? "adjust-stock-reason-error" : undefined}
                placeholder="مثال: عجز جرد فعلي أو تلف تخزين"
                className={`w-full h-9 px-2 border rounded-lg ${adjustFieldErrors.reason ? "border-rose-500 bg-rose-50/40" : ""}`}
              />
              {adjustFieldErrors.reason && <p id="adjust-stock-reason-error" className="mt-1 text-rose-700 font-bold">{adjustFieldErrors.reason}</p>}
            </div>

            {adjConfirmOpen && (
              <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 space-y-1 text-amber-950">
                <strong className="block text-xs">تأكيد أثر التسوية الجردية قبل الترحيل:</strong>
                <p>المخزن: <b>{selectedWhName}</b> — الصنف: <b>{selectedProdName}</b></p>
                <p>الكمية: <b>{currentBal}</b> ← <b>{afterBal} {adjUnit.unitName}</b></p>
                <p>القيمة التقديرية: <b>{formatCurrency(Math.max(0, currentBal) * unitCost)}</b> ← <b>{formatCurrency(Math.max(0, afterBal) * unitCost)}</b></p>
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="outline" onClick={() => { if (adjConfirmOpen) setAdjConfirmOpen(false); else setShowAdjust(false); }}>
                {adjConfirmOpen ? "رجوع للتعديل" : "إلغاء"}
              </Button>
              <Button type="submit" disabled={busy}>
                {busy ? "جاري الحفظ..." : adjConfirmOpen ? "تأكيد وترحيل التسوية" : "مراجعة وتأكيد التسوية"}
              </Button>
            </div>
          </form>
        </div>
        );
      })()}
    </AppShell>
  );
}
