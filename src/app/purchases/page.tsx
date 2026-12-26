"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import {
  ShoppingCart,
  PlusCircle,
  FileSpreadsheet,
  Search,
  Building2,
  Truck,
  Scale,
  CheckCircle2,
  Calendar,
  Layers,
  Printer,
  Ban,
} from "lucide-react";
import { AppShell } from "@/components/layout/app-shell";
import { StatCard } from "@/components/ui/stat-card";
import { Button } from "@/components/ui/button";
import { PanelDialog } from "@/components/ui/panel-dialog";
import { StatusBadge } from "@/components/ui/status-badge";
import { formatCurrency, formatDate } from "@/lib/utils";
import { computeGoodsReceiptDisplayWeightKg, formatWeightTons } from "@/lib/weight-conversion";
import { createClient } from "@/lib/supabase/client";
import { useRealtimeRefresh } from "@/lib/supabase/realtime";
import { cancelGoodsReceiptAction } from "@/server/actions/purchases";

interface PurchaseReceiptRow {
  id: string;
  receipt_number: string;
  supplier_name: string;
  receipt_date: string;
  warehouse_name: string;
  truck_plate: string;
  net_weight_kg: number;
  weight_source: "WEIGHBRIDGE" | "ESTIMATED" | "UNKNOWN";
  base_cost: number;
  freight_expense: number;
  unloading_expense: number;
  total_landed_cost: number;
  status: "RECEIVED" | "APPROVED" | "VERIFIED" | "PENDING" | "CANCELLED";
  cancellation_reason?: string | null;
  items_summary: string;
}

export default function PurchasesPage() {
  const [receipts, setReceipts] = useState<PurchaseReceiptRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [cancelTarget, setCancelTarget] = useState<PurchaseReceiptRow | null>(null);
  const [cancelReason, setCancelReason] = useState("");
  const [cancelError, setCancelError] = useState("");
  const [cancelling, setCancelling] = useState(false);
  const [actionBanner, setActionBanner] = useState<{ type: "success" | "error"; message: string } | null>(null);

  const loadReceipts = async (silent = false) => {
    if (!silent) setLoading(true);
    const supabase = createClient();
    const [receiptResult, supplierResult, warehouseResult, lineResult, expenseResult, productResult, unitResult] = await Promise.all([
      supabase.from("goods_receipts").select("*").order("receipt_date", { ascending: false }),
      supabase.from("suppliers").select("id,name_ar"),
      supabase.from("warehouses").select("id,name_ar"),
      supabase.from("goods_receipt_lines").select("goods_receipt_id,product_id,entered_unit_id,received_qty_entered,purchase_unit_price,total_line_cost"),
      supabase.from("goods_receipt_expenses").select("goods_receipt_id,expense_type,amount"),
      supabase.from("products").select("id,name_ar,bag_weight_kg"),
      supabase.from("units").select("id,code,name_ar"),
    ]);
    const queryError = [receiptResult, supplierResult, warehouseResult, lineResult, expenseResult, productResult, unitResult].find((result) => result.error)?.error;

    if (queryError) {
      setLoadError(queryError.message);
      setReceipts([]);
      setLoading(false);
      return;
    }

    const suppliers = new Map((supplierResult.data || []).map((supplier) => [supplier.id, supplier.name_ar]));
    const warehouses = new Map((warehouseResult.data || []).map((warehouse) => [warehouse.id, warehouse.name_ar]));
    const products = new Map((productResult.data || []).map((product) => [product.id, product.name_ar]));
    const productBagWeights = new Map((productResult.data || []).map((product: any) => [product.id, product.bag_weight_kg ? Number(product.bag_weight_kg) : null]));
    const units = new Map((unitResult.data || []).map((unit) => [unit.id, unit.name_ar]));
    const unitCodes = new Map((unitResult.data || []).map((unit: any) => [unit.id, String(unit.code || "")]));
    const linesByReceipt = new Map<string, NonNullable<typeof lineResult.data>>();
    for (const line of lineResult.data || []) {
      const current = linesByReceipt.get(line.goods_receipt_id) || [];
      current.push(line);
      linesByReceipt.set(line.goods_receipt_id, current);
    }
    const expensesByReceipt = new Map<string, NonNullable<typeof expenseResult.data>>();
    for (const expense of expenseResult.data || []) {
      const current = expensesByReceipt.get(expense.goods_receipt_id) || [];
      current.push(expense);
      expensesByReceipt.set(expense.goods_receipt_id, current);
    }

    setReceipts((receiptResult.data || []).map((receipt) => {
      const lines = linesByReceipt.get(receipt.id) || [];
      const expenses = expensesByReceipt.get(receipt.id) || [];
      const baseCost = lines.reduce((sum, line) => sum + Number(line.received_qty_entered) * Number(line.purchase_unit_price), 0);
      const freightExpense = expenses.filter((expense) => expense.expense_type === "FREIGHT").reduce((sum, expense) => sum + Number(expense.amount), 0);
      const unloadingExpense = expenses.filter((expense) => expense.expense_type === "UNLOADING_MASHAL" || expense.expense_type === "WEIGHING").reduce((sum, expense) => sum + Number(expense.amount), 0);
      const weightInfo = computeGoodsReceiptDisplayWeightKg({
        netWeightKg: receipt.net_weight_kg,
        grossWeightKg: receipt.gross_weight_kg,
        tareWeightKg: receipt.tare_weight_kg,
        lines: lines.map((line) => ({
          receivedQty: Number(line.received_qty_entered || 0),
          unitCode: unitCodes.get(line.entered_unit_id) || "",
          bagWeightKg: productBagWeights.get(line.product_id) ?? null,
        })),
      });
      return {
        id: receipt.id,
        receipt_number: receipt.receipt_number,
        supplier_name: suppliers.get(receipt.supplier_id) || "مورد غير مسجل",
        receipt_date: receipt.receipt_date,
        warehouse_name: warehouses.get(receipt.warehouse_id) || "مخزن غير مسجل",
        truck_plate: receipt.truck_plate || "-",
        net_weight_kg: weightInfo.kg,
        weight_source: weightInfo.source,
        base_cost: baseCost,
        freight_expense: freightExpense,
        unloading_expense: unloadingExpense,
        total_landed_cost: baseCost + expenses.reduce((sum, expense) => sum + Number(expense.amount), 0),
        status: (receipt.status === "CANCELLED"
          ? "CANCELLED"
          : receipt.status === "APPROVED"
            ? "APPROVED"
            : receipt.status === "VERIFIED"
              ? "VERIFIED"
              : "RECEIVED") as PurchaseReceiptRow["status"],
        cancellation_reason: receipt.cancellation_reason || null,
        items_summary: lines.map((line) => `${products.get(line.product_id) || "صنف"} (${line.received_qty_entered} ${units.get(line.entered_unit_id) || "وحدة"})`).join("، "),
      };
    }));
    setLoadError("");
    setLoading(false);
  };

  useRealtimeRefresh(
    ["goods_receipts", "goods_receipt_lines", "goods_receipt_expenses", "suppliers", "warehouses", "products", "units"],
    () => loadReceipts(true)
  );

  useEffect(() => { void loadReceipts(); }, []);

  const filteredReceipts = receipts.filter(
    (r) =>
      r.receipt_number.toLowerCase().includes(searchQuery.toLowerCase()) ||
      r.supplier_name.includes(searchQuery) ||
      r.items_summary.includes(searchQuery)
  );
  const currentMonth = new Date().toISOString().slice(0, 7);
  const activeReceipts = receipts.filter((receipt) => receipt.status !== "CANCELLED");
  const monthReceipts = activeReceipts.filter((receipt) => receipt.receipt_date.slice(0, 7) === currentMonth);
  const totalBaseCost = monthReceipts.reduce((sum, receipt) => sum + receipt.base_cost, 0);
  const totalFreight = activeReceipts.reduce((sum, receipt) => sum + receipt.freight_expense, 0);
  const totalUnloading = activeReceipts.reduce((sum, receipt) => sum + receipt.unloading_expense, 0);
  const totalTons = activeReceipts.reduce((sum, receipt) => sum + receipt.net_weight_kg, 0) / 1000;

  return (
    <AppShell title="المشتريات والاستلام" breadcrumb="المشتريات">
      {actionBanner && (
        <div
          role={actionBanner.type === "error" ? "alert" : "status"}
          className={`mb-4 rounded-lg border px-4 py-3 text-xs font-bold ${
            actionBanner.type === "error"
              ? "border-rose-200 bg-rose-50 text-rose-800"
              : "border-emerald-200 bg-emerald-50 text-emerald-800"
          }`}
        >
          {actionBanner.message}
        </div>
      )}
      {/* Header Actions */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 mb-6">
        <div>
          <h1 className="text-xl md:text-2xl font-extrabold text-foreground tracking-tight">
            أذون استلام المشتريات وتكاليف التوريد
          </h1>
          <p className="text-muted text-xs mt-1">
            تسجيل شحنات التوريد من المصانع، فحص أوزان الميزان البسكول، وتوزيع النولون والعتالة على تكلفة الوحدة.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Link href="/purchases/new">
            <Button variant="default" size="default">
              <PlusCircle className="w-4 h-4" />
              <span>تسجيل استلام بضاعة</span>
            </Button>
          </Link>
          <Button
            variant="soft"
            size="default"
            onClick={() => {
              const escapeCsv = (value: unknown) => `"${String(value ?? "").replaceAll('"', '""')}"`;
              const header = ["رقم الإذن", "المورد", "التاريخ", "المخزن", "الصنف والوزن", "سعر البضاعة", "النولون والعتالة", "التكلفة الشاملة"];
              const rows = filteredReceipts.map((receipt) => [
                receipt.receipt_number,
                receipt.supplier_name,
                receipt.receipt_date,
                receipt.warehouse_name,
                receipt.items_summary,
                receipt.base_cost,
                receipt.freight_expense + receipt.unloading_expense,
                receipt.total_landed_cost,
              ]);
              const csv = "\ufeff" + [header, ...rows].map((row) => row.map(escapeCsv).join(",")).join("\n");
              const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
              const link = document.createElement("a");
              link.href = url;
              link.download = `purchase-receipts-${new Date().toISOString().slice(0, 10)}.csv`;
              document.body.appendChild(link);
              link.click();
              document.body.removeChild(link);
              window.setTimeout(() => URL.revokeObjectURL(url), 1000);
            }}
          >
            <FileSpreadsheet className="w-4 h-4" />
            <span>تصدير CSV</span>
          </Button>
        </div>
      </div>

      {/* KPI Stats */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
        <StatCard
          title="مشتريات الشهر المعتمدة"
          value={formatCurrency(totalBaseCost)}
          subtitle={`${monthReceipts.length} إذن استلام هذا الشهر`}
          icon={<ShoppingCart className="w-5 h-5 text-brand" />}
        />
        <StatCard
          title="مصاريف النقل والنولون المحملة"
          value={formatCurrency(totalFreight)}
          subtitle="إجمالي النولون المسجل"
          icon={<Truck className="w-5 h-5 text-status-blue" />}
        />
        <StatCard
          title="مصاريف العتالة والمشال"
          value={formatCurrency(totalUnloading)}
          subtitle="إجمالي العتالة والميزان المسجل"
          icon={<Layers className="w-5 h-5 text-status-amber" />}
        />
        <StatCard
          title="إجمالي أوزان الشحنات"
          value={`${totalTons.toFixed(3)} طن`}
          subtitle="إجمالي الوزن الصافي المسجل"
          icon={<Scale className="w-5 h-5 text-status-green" />}
        />
      </div>

      {/* Search Bar */}
      <div className="bg-surface border border-border rounded-card p-4 shadow-card mb-6">
        <div className="flex items-center justify-between gap-4">
          <div className="relative w-full sm:w-72">
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="بحث برقم الإذن أو المورد أو المادة..."
              className="w-full bg-[#f8fafc] border border-border rounded-element py-1.5 pr-8 pl-3 text-xs outline-none focus:border-brand transition-colors"
            />
            <Search className="w-3.5 h-3.5 absolute right-2.5 top-2.5 text-muted pointer-events-none" />
          </div>
        </div>
      </div>

      {/* Receipts Table */}
      <div className="bg-surface border border-border rounded-card shadow-card overflow-hidden">
        <div className="space-y-3 p-3 md:hidden" aria-label="قائمة أذون الاستلام على الهاتف">
          {filteredReceipts.length === 0 ? (
            <div className="py-8 text-center text-xs text-muted">{loading ? "جاري تحميل أذون الاستلام..." : loadError || "لا توجد أذون استلام مسجلة"}</div>
          ) : filteredReceipts.map((rcpt) => (
            <article key={rcpt.id} className="rounded-card border border-border bg-white p-4">
              <div className="flex items-start justify-between gap-3">
                <div><h2 className="font-extrabold">{rcpt.receipt_number}</h2><p className="mt-1 text-[11px] text-muted">{formatDate(rcpt.receipt_date)}</p></div>
                <StatusBadge
                  label={
                    rcpt.status === "CANCELLED"
                      ? "ملغى"
                      : rcpt.status === "APPROVED" || rcpt.status === "VERIFIED"
                        ? "معتمد ومُرحّل للمخزون"
                        : "قيد الاستلام"
                  }
                  variant={rcpt.status === "CANCELLED" ? "red" : rcpt.status === "APPROVED" || rcpt.status === "VERIFIED" ? "green" : "blue"}
                />
              </div>
              <dl className="mt-3 grid grid-cols-2 gap-2 text-xs">
                <div className="col-span-2"><dt className="text-[10px] text-muted">المورد / المخزن</dt><dd className="font-bold">{rcpt.supplier_name} · {rcpt.warehouse_name}</dd></div>
                <div className="col-span-2"><dt className="text-[10px] text-muted">بيان البضاعة والوزن</dt><dd className="font-bold">{rcpt.items_summary}</dd><dd className="text-[10px] text-muted">شاحنة: {rcpt.truck_plate} | {rcpt.weight_source === "UNKNOWN" ? "غير موزون" : `صافي${rcpt.weight_source === "ESTIMATED" ? " تقديري" : ""}: ${formatWeightTons(rcpt.net_weight_kg / 1000)} طن`}</dd>{rcpt.cancellation_reason && <dd className="mt-1 text-[11px] font-bold text-rose-700">سبب الإلغاء: {rcpt.cancellation_reason}</dd>}</div>
                <div><dt className="text-[10px] text-muted">سعر البضاعة</dt><dd className="font-bold">{formatCurrency(rcpt.base_cost)}</dd></div>
                <div><dt className="text-[10px] text-muted">التكلفة الشاملة</dt><dd className="font-extrabold text-brand">{formatCurrency(rcpt.total_landed_cost)}</dd></div>
              </dl>
              <div className="mt-3 flex gap-2">
                <button type="button" onClick={() => window.print()} className="inline-flex h-9 items-center gap-1 rounded-lg border px-3 text-xs font-medium"><Printer className="h-3.5 w-3.5" />طباعة</button>
                {rcpt.status !== "CANCELLED" && (
                  <button
                    type="button"
                    onClick={() => {
                      setCancelTarget(rcpt);
                      setCancelReason("");
                      setCancelError("");
                    }}
                    className="inline-flex h-9 items-center gap-1 rounded-lg border border-rose-200 px-3 text-xs font-bold text-rose-700"
                  >
                    <Ban className="h-3.5 w-3.5" />إلغاء
                  </button>
                )}
              </div>
            </article>
          ))}
        </div>
        <div role="region" aria-label="قائمة أذون الاستلام" tabIndex={0} className="hidden overflow-x-auto focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand md:block">
          <table className="w-full min-w-[980px] text-right text-xs">
            <thead>
              <tr className="bg-[#f8fafc] text-muted border-b border-border">
                <th className="py-3 px-4 font-bold">رقم إذن الاستلام</th>
                <th className="py-3 px-4 font-bold">المورد / المصنع</th>
                <th className="py-3 px-4 font-bold">تاريخ التوريد</th>
                <th className="py-3 px-4 font-bold">المخزن المستلم</th>
                <th className="py-3 px-4 font-bold">بيان البضاعة والوزن</th>
                <th className="py-3 px-4 font-bold">سعر البضاعة الصافي</th>
                <th className="py-3 px-4 font-bold">النولون والعتالة</th>
                <th className="py-3 px-4 font-bold">التكلفة الشاملة للطبقة</th>
                <th className="py-3 px-4 font-bold text-center">الحالة</th>
                <th className="px-4 py-3 text-center font-bold">طباعة</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {filteredReceipts.length === 0 && (
                <tr><td colSpan={10} className="py-8 text-center text-muted">{loading ? "جاري تحميل أذون الاستلام..." : loadError || "لا توجد أذون استلام مسجلة"}</td></tr>
              )}
              {filteredReceipts.map((rcpt) => (
                <tr key={rcpt.id} className="hover:bg-black/[0.01] transition-colors">
                  <td className="py-3.5 px-4 font-extrabold text-foreground">{rcpt.receipt_number}</td>
                  <td className="py-3.5 px-4 font-bold text-foreground">{rcpt.supplier_name}</td>
                  <td className="py-3.5 px-4 text-muted">{formatDate(rcpt.receipt_date)}</td>
                  <td className="py-3.5 px-4 text-muted">{rcpt.warehouse_name}</td>
                  <td className="py-3.5 px-4">
                    <span className="block font-bold text-foreground">{rcpt.items_summary}</span>
                    <span className="text-[10px] text-muted">
                      شاحنة: {rcpt.truck_plate} | {rcpt.weight_source === "UNKNOWN" ? "غير موزون" : `صافي${rcpt.weight_source === "ESTIMATED" ? " تقديري" : ""}: ${formatWeightTons(rcpt.net_weight_kg / 1000)} طن`}
                    </span>
                    {rcpt.cancellation_reason && (
                      <span className="mt-1 block text-[11px] font-bold text-rose-700">
                        سبب الإلغاء: {rcpt.cancellation_reason}
                      </span>
                    )}
                  </td>
                  <td className="py-3.5 px-4 font-bold text-foreground">
                    {formatCurrency(rcpt.base_cost)}
                  </td>
                  <td className="py-3.5 px-4 text-status-blue font-semibold">
                    +{formatCurrency(rcpt.freight_expense + rcpt.unloading_expense)}
                  </td>
                  <td className="py-3.5 px-4 font-extrabold text-brand">
                    {formatCurrency(rcpt.total_landed_cost)}
                  </td>
                  <td className="py-3.5 px-4 text-center">
                    <StatusBadge
                      label={
                        rcpt.status === "CANCELLED"
                          ? "ملغى"
                          : rcpt.status === "APPROVED" || rcpt.status === "VERIFIED"
                            ? "معتمد ومُرحّل للمخزون"
                            : "قيد الاستلام"
                      }
                      variant={rcpt.status === "CANCELLED" ? "red" : rcpt.status === "APPROVED" || rcpt.status === "VERIFIED" ? "green" : "blue"}
                    />
                  </td>
                  <td className="px-4 py-3.5 text-center">
                    <button
                      onClick={() => window.print()}
                      className="inline-flex items-center gap-1 text-[11px] text-gray-600 hover:text-brand font-medium px-2 py-1 rounded-lg hover:bg-brand-soft transition-colors"
                    >
                      <Printer className="w-3.5 h-3.5" />
                      طباعة
                    </button>
                    {rcpt.status !== "CANCELLED" && (
                      <button
                        type="button"
                        onClick={() => {
                          setCancelTarget(rcpt);
                          setCancelReason("");
                          setCancelError("");
                        }}
                        className="ms-2 inline-flex items-center gap-1 rounded-lg border border-rose-200 px-2 py-1 text-[11px] font-bold text-rose-700"
                      >
                        <Ban className="h-3.5 w-3.5" />إلغاء
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {cancelTarget && (
        <PanelDialog
          ariaLabelledBy="cancel-gr-title"
          onClose={() => { if (!cancelling) setCancelTarget(null); }}
          panelClassName="w-full max-w-md"
        >
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (cancelReason.trim().length < 3) {
                setCancelError("يرجى كتابة سبب إلغاء واضح (3 أحرف على الأقل).");
                return;
              }
              setCancelling(true);
              setCancelError("");
              const res = await cancelGoodsReceiptAction(cancelTarget.id, cancelReason.trim());
              setCancelling(false);
              if (!res.success) {
                setCancelError(res.message || "تعذر إلغاء إذن الاستلام.");
                return;
              }
              const cancelledNum = cancelTarget.receipt_number;
              setCancelTarget(null);
              setCancelReason("");
              setActionBanner({ type: "success", message: `تم إلغاء إذن الاستلام ${cancelledNum} عكسياً بعد التحقق من الرصيد.` });
              await loadReceipts(true);
            }}
            className="w-full space-y-4 rounded-2xl bg-white p-6 text-xs shadow-2xl"
          >
            <h3 id="cancel-gr-title" className="text-base font-extrabold text-rose-800">
              إلغاء إذن الاستلام {cancelTarget.receipt_number}
            </h3>
            <p className="text-muted">سيتم عكس الكميات والتكلفة وحساب المورد ({cancelTarget.supplier_name}) إذا كان الرصيد متاحاً.</p>
            {cancelError && <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 font-bold text-rose-800">{cancelError}</p>}
            <div>
              <label htmlFor="cancel-gr-reason" className="mb-1 block font-bold">سبب الإلغاء *</label>
              <textarea
                id="cancel-gr-reason"
                rows={3}
                required
                minLength={3}
                value={cancelReason}
                onChange={(e) => setCancelReason(e.target.value)}
                placeholder="مثال: تكرار الإذن أو رفض الشحنة لعدم المطابقة..."
                className="w-full rounded-lg border border-border p-2.5 text-xs outline-none focus:border-brand"
              />
            </div>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => setCancelTarget(null)} disabled={cancelling}>إغلاق</Button>
              <Button type="submit" variant="destructive" disabled={cancelling}>
                {cancelling ? "جارٍ الإلغاء..." : "تأكيد الإلغاء العكسي"}
              </Button>
            </div>
          </form>
        </PanelDialog>
      )}
    </AppShell>
  );
}
