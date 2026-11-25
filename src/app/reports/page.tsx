"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  BarChart3,
  Calendar as CalendarIcon,
  Printer,
  ChevronRight,
  ChevronLeft,
  Boxes,
  Wallet,
  Users,
  BookmarkCheck,
  Save,
  TrendingUp,
} from "lucide-react";
import { AppShell } from "@/components/layout/app-shell";
import { StatCard } from "@/components/ui/stat-card";
import { Button } from "@/components/ui/button";
import { formatCurrency, formatDate } from "@/lib/utils";
import { createClient } from "@/lib/supabase/client";
import { saveInventorySnapshotAction } from "@/server/actions/reports";

type AuditPeriodType = "DAILY" | "WEEKLY" | "MONTHLY" | "YEARLY" | "CUSTOM";

const ARABIC_DAYS = ["السبت", "الأحد", "الإثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة"];
const ARABIC_MONTHS = [
  "يناير", "فبراير", "مارس", "أبريل", "مايو", "يونيو",
  "يوليو", "أغسطس", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر",
];

function toYmd(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export default function ReportsAndInventoryAuditPage() {
  const [activeTab, setActiveTab] = useState<"CALENDAR" | "AUDIT" | "DEBT_AGING">("CALENDAR");
  const [loading, setLoading] = useState(true);

  // Raw live Supabase datasets
  const [org, setOrg] = useState<any>(null);
  const [products, setProducts] = useState<any[]>([]);
  const [units, setUnits] = useState<any[]>([]);
  const [invoices, setInvoices] = useState<any[]>([]);
  const [purchases, setPurchases] = useState<any[]>([]);
  const [reservations, setReservations] = useState<any[]>([]);
  const [receipts, setReceipts] = useState<any[]>([]);
  const [expenses, setExpenses] = useState<any[]>([]);
  const [stockMovements, setStockMovements] = useState<any[]>([]);
  const [customers, setCustomers] = useState<any[]>([]);
  const [snapshots, setSnapshots] = useState<any[]>([]);

  // Calendar State
  const today = useMemo(() => new Date(), []);
  const [calYear, setCalYear] = useState(today.getFullYear());
  const [calMonth, setCalMonth] = useState(today.getMonth()); // 0-11
  const [selectedDate, setSelectedDate] = useState(toYmd(today));
  const [dayTypeFilter, setDayTypeFilter] = useState<"ALL" | "SALES" | "PURCHASES" | "FINANCE" | "RESERVATIONS">("ALL");

  // Period Audit State
  const [periodType, setPeriodType] = useState<AuditPeriodType>("DAILY");
  const [customStart, setCustomStart] = useState(toYmd(today));
  const [customEnd, setCustomEnd] = useState(toYmd(today));
  const [pdfIncludePrices, setPdfIncludePrices] = useState(true);
  const [pdfIncludeSignatures, setPdfIncludeSignatures] = useState(true);
  const [savingSnap, setSavingSnap] = useState(false);

  const loadAllData = async () => {
    setLoading(true);
    const supabase = createClient();

    const [
      { data: orgData },
      { data: prods },
      { data: un },
      { data: invs },
      { data: grs },
      { data: ress },
      { data: recs },
      { data: exps },
      { data: movs },
      { data: custs },
      { data: snaps },
    ] = await Promise.all([
      supabase.from("organizations").select("*").single(),
      supabase.from("products").select("*, unit:units(name_ar), category:product_categories(name_ar)").eq("is_active", true).order("name_ar"),
      supabase.from("units").select("id,name_ar"),
      supabase
        .from("sales_invoices")
        .select("id,invoice_number,invoice_date,status,total_amount,paid_amount,remaining_balance,customer:customers!sales_invoices_customer_id_fkey(name_ar), sales_invoice_lines(product_id,base_quantity,historical_cogs,total_line_amount,is_scrap,is_superseded)")
        .order("invoice_date", { ascending: false }),
      supabase
        .from("goods_receipts")
        .select("id,receipt_number,receipt_date,supplier:suppliers(name_ar), goods_receipt_lines(base_unit_qty,total_line_cost)")
        .order("receipt_date", { ascending: false }),
      supabase
        .from("reservations")
        .select("id,reservation_number,reservation_date,status,total_amount,paid_amount,customer:customers!reservations_customer_id_fkey(name_ar), reservation_lines(product_id,base_quantity,fulfilled_base_qty)")
        .order("reservation_date", { ascending: false }),
      supabase.from("receipts").select("id,receipt_number,receipt_date,amount,payment_method,verification_status,customer:customers(name_ar)").order("receipt_date", { ascending: false }),
      supabase.from("expenses").select("*").order("expense_date", { ascending: false }),
      supabase.from("stock_movements").select("*").order("movement_at", { ascending: false }),
      supabase.from("customers").select("*").is("parent_customer_id", null).order("current_balance", { ascending: false }),
      supabase.from("inventory_snapshots").select("*").order("created_at", { ascending: false }).limit(12),
    ]);

    setOrg(orgData);
    setProducts(prods || []);
    setUnits(un || []);
    setInvoices(invs || []);
    setPurchases(grs || []);
    setReservations(ress || []);
    setReceipts(recs || []);
    setExpenses(exps || []);
    setStockMovements(movs || []);
    setCustomers(custs || []);
    setSnapshots(snaps || []);
    setLoading(false);
  };

  useEffect(() => {
    void loadAllData();
  }, []);

  // Build Daily Map for Calendar
  const dailyActivityMap = useMemo(() => {
    const map = new Map<string, { salesCount: number; salesTotal: number; purchCount: number; resCount: number; recTotal: number; expTotal: number }>();
    const ensure = (dt: string) => {
      if (!map.has(dt)) map.set(dt, { salesCount: 0, salesTotal: 0, purchCount: 0, resCount: 0, recTotal: 0, expTotal: 0 });
      return map.get(dt)!;
    };
    invoices.filter((i) => i.status !== "CANCELLED").forEach((i) => {
      const e = ensure(i.invoice_date);
      e.salesCount++;
      e.salesTotal += Number(i.total_amount || 0);
    });
    purchases.forEach((p) => { ensure(p.receipt_date).purchCount++; });
    reservations.filter((r) => r.status !== "CANCELLED").forEach((r) => { ensure(r.reservation_date).resCount++; });
    receipts.filter((r) => r.verification_status === "APPROVED").forEach((r) => {
      ensure(r.receipt_date).recTotal += Number(r.amount || 0);
    });
    expenses.forEach((x) => { ensure(x.expense_date).expTotal += Number(x.amount || 0); });
    return map;
  }, [invoices, purchases, reservations, receipts, expenses]);

  // Calendar Grid Days
  const calendarDays = useMemo(() => {
    const firstDay = new Date(calYear, calMonth, 1);
    const daysInMonth = new Date(calYear, calMonth + 1, 0).getDate();
    // Saturday = 0 in Arabic week (JS getDay(): Sun=0..Sat=6 -> Sat becomes (6+1)%7 = 0!)
    const startOffset = (firstDay.getDay() + 1) % 7;
    const cells: Array<{ dateStr: string | null; dayNum: number | null }> = [];
    for (let i = 0; i < startOffset; i++) cells.push({ dateStr: null, dayNum: null });
    for (let d = 1; d <= daysInMonth; d++) {
      const ds = `${calYear}-${String(calMonth + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
      cells.push({ dateStr: ds, dayNum: d });
    }
    return cells;
  }, [calYear, calMonth]);

  // Selected Day Details + Previous Day Comparison
  const prevDateStr = useMemo(() => {
    const d = new Date(selectedDate);
    d.setDate(d.getDate() - 1);
    return toYmd(d);
  }, [selectedDate]);

  const dayInvoices = invoices.filter((i) => i.invoice_date === selectedDate);
  const dayPurchases = purchases.filter((p) => p.receipt_date === selectedDate);
  const dayReservations = reservations.filter((r) => r.reservation_date === selectedDate);
  const dayReceipts = receipts.filter((r) => r.receipt_date === selectedDate);
  const dayExpenses = expenses.filter((e) => e.expense_date === selectedDate);

  const selectedDayStats = dailyActivityMap.get(selectedDate) || { salesCount: 0, salesTotal: 0, purchCount: 0, resCount: 0, recTotal: 0, expTotal: 0 };
  const prevDayStats = dailyActivityMap.get(prevDateStr) || { salesCount: 0, salesTotal: 0, purchCount: 0, resCount: 0, recTotal: 0, expTotal: 0 };

  // Audit Period Range Resolution
  const { periodStart, periodEnd, periodLabelAr, pdfFileName } = useMemo(() => {
    const now = new Date();
    const todayStr = toYmd(now);
    if (periodType === "DAILY") {
      return {
        periodStart: todayStr,
        periodEnd: todayStr,
        periodLabelAr: `الجرد اليومي ليوم ${todayStr}`,
        pdfFileName: `جرد_يومي_${todayStr}`,
      };
    }
    if (periodType === "WEEKLY") {
      const start = new Date(now);
      start.setDate(now.getDate() - 6);
      const s = toYmd(start);
      return {
        periodStart: s,
        periodEnd: todayStr,
        periodLabelAr: `الجرد الأسبوعي (من ${s} إلى ${todayStr})`,
        pdfFileName: `جرد_اسبوعي_${s}_الى_${todayStr}`,
      };
    }
    if (periodType === "MONTHLY") {
      const ym = todayStr.slice(0, 7);
      return {
        periodStart: `${ym}-01`,
        periodEnd: todayStr,
        periodLabelAr: `الجرد الشهري لشهر ${ym}`,
        pdfFileName: `جرد_شهري_${ym}`,
      };
    }
    if (periodType === "YEARLY") {
      const y = String(now.getFullYear());
      return {
        periodStart: `${y}-01-01`,
        periodEnd: `${y}-12-31`,
        periodLabelAr: `الجرد السنوي لعام ${y}`,
        pdfFileName: `جرد_سنوي_${y}`,
      };
    }
    return {
      periodStart: customStart,
      periodEnd: customEnd,
      periodLabelAr: `جرد فترة مخصصة (من ${customStart} إلى ${customEnd})`,
      pdfFileName: `جرد_فترة_${customStart}_الى_${customEnd}`,
    };
  }, [periodType, customStart, customEnd]);

  // Compile Period Audit Lines per Product
  const auditData = useMemo(() => {
    const reservedByProd = new Map<string, number>();
    reservations
      .filter((r) => ["RESERVED", "PARTIAL_DELIVERY"].includes(r.status))
      .forEach((r) => {
        (r.reservation_lines || []).forEach((rl: any) => {
          const rem = Math.max(0, Number(rl.base_quantity || 0) - Number(rl.fulfilled_base_qty || 0));
          reservedByProd.set(rl.product_id, (reservedByProd.get(rl.product_id) || 0) + rem);
        });
      });

    const lines = products.map((p) => {
      let opening = 0;
      let inbound = 0;
      let outbound = 0;

      stockMovements.forEach((m) => {
        if (m.product_id !== p.id) return;
        const mDate = String(m.movement_at).slice(0, 10);
        const qty = Number(m.quantity || 0);
        if (mDate < periodStart) {
          opening += qty;
        } else if (mDate <= periodEnd) {
          if (qty > 0) inbound += qty;
          else outbound += Math.abs(qty);
        }
      });

      const closing = Number((opening + inbound - outbound).toFixed(3));
      const reserved = Number((reservedByProd.get(p.id) || 0).toFixed(3));
      const costValue = Math.max(0, closing) * Number(p.replacement_cost || 0);
      const saleValue = Math.max(0, closing) * Number(p.current_sale_price || 0);

      return {
        id: p.id,
        code: p.code,
        name: p.name_ar,
        unit: p.unit?.name_ar || "وحدة",
        opening: Number(opening.toFixed(3)),
        inbound: Number(inbound.toFixed(3)),
        outbound: Number(outbound.toFixed(3)),
        reserved,
        closing,
        costValue,
        saleValue,
      };
    });

    const periodInvoices = invoices.filter(
      (i) => ["APPROVED", "COMPLETED"].includes(i.status) && i.invoice_date >= periodStart && i.invoice_date <= periodEnd
    );
    const totalSales = periodInvoices.reduce((s, i) => s + Number(i.total_amount || 0), 0);
    const totalCogs = periodInvoices.reduce(
      (s, i) =>
        s +
        (i.sales_invoice_lines || [])
          .filter((l: any) => !l.is_superseded)
          .reduce((ls: number, l: any) => ls + Number(l.historical_cogs || 0), 0),
      0
    );
    const totalReceipts = receipts
      .filter((r) => r.verification_status === "APPROVED" && r.receipt_date >= periodStart && r.receipt_date <= periodEnd)
      .reduce((s, r) => s + Number(r.amount || 0), 0);
    const totalExpenses = expenses
      .filter((e) => e.expense_date >= periodStart && e.expense_date <= periodEnd)
      .reduce((s, e) => s + Number(e.amount || 0), 0);

    return {
      lines,
      totalSales,
      totalCogs,
      grossProfit: totalSales - totalCogs,
      totalReceipts,
      totalExpenses,
      totalStockCostValue: lines.reduce((s, l) => s + l.costValue, 0),
    };
  }, [products, stockMovements, reservations, invoices, receipts, expenses, periodStart, periodEnd]);

  // Pro Date-Named PDF Print Trigger (Req #2)
  const handlePrintNamedPdf = () => {
    const prevTitle = document.title;
    document.title = pdfFileName;
    setTimeout(() => {
      window.print();
      setTimeout(() => {
        document.title = prevTitle;
      }, 600);
    }, 100);
  };

  const handleSaveSnapshot = async () => {
    setSavingSnap(true);
    try {
      await saveInventorySnapshotAction({
        snapshot_title: periodLabelAr,
        period_type: periodType,
        period_start: periodStart,
        period_end: periodEnd,
        summary_json: {
          totalSales: auditData.totalSales,
          totalCogs: auditData.totalCogs,
          grossProfit: auditData.grossProfit,
          totalStockCostValue: auditData.totalStockCostValue,
        },
        lines_json: auditData.lines,
      });
      await loadAllData();
      alert(`تم حفظ لقطة "${periodLabelAr}" في الأرشيف بنجاح!`);
    } catch (err: any) {
      alert(err.message);
    } finally {
      setSavingSnap(false);
    }
  };

  return (
    <AppShell title="التقارير والجرد والتقويم الشهري" breadcrumb="التقارير والجرد">
      <div className="space-y-6">
        {/* Top Screen Header (Hidden in Print) */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 print:hidden">
          <div>
            <h1 className="text-xl md:text-2xl font-extrabold flex items-center gap-2">
              <BarChart3 className="w-6 h-6 text-brand" />
              <span>مركز التقارير والجرد والتقويم الشهري</span>
            </h1>
            <p className="text-xs text-muted mt-1">
              تقويم يومي تفاعلي، جرد يومي/أسبوعي/شهري/سنوي/مخصص، وتصدير PDF احترافي متسمي بالتاريخ
            </p>
          </div>

          <div className="flex gap-2">
            <Button variant="secondary" onClick={handleSaveSnapshot} disabled={savingSnap}>
              <Save className="w-4 h-4" />
              <span>{savingSnap ? "جاري الحفظ..." : "حفظ لقطة الجرد"}</span>
            </Button>
            <Button variant="default" onClick={() => { setActiveTab("AUDIT"); setTimeout(handlePrintNamedPdf, 150); }}>
              <Printer className="w-4 h-4" />
              <span>استخراج PDF احترافي ({pdfFileName}.pdf)</span>
            </Button>
          </div>
        </div>

        {/* Navigation Tabs */}
        <div className="flex flex-wrap gap-2 bg-surface p-1.5 rounded-xl border border-border w-fit print:hidden">
          <button
            onClick={() => setActiveTab("CALENDAR")}
            className={`px-4 py-2 rounded-lg text-xs font-extrabold flex items-center gap-2 transition-all ${
              activeTab === "CALENDAR" ? "bg-brand text-white" : "text-muted hover:text-foreground"
            }`}
          >
            <CalendarIcon className="w-4 h-4" />
            <span>التقويم الشهري التفاعلي (حركة كل يوم)</span>
          </button>
          <button
            onClick={() => setActiveTab("AUDIT")}
            className={`px-4 py-2 rounded-lg text-xs font-extrabold flex items-center gap-2 transition-all ${
              activeTab === "AUDIT" ? "bg-nav text-white" : "text-muted hover:text-foreground"
            }`}
          >
            <Boxes className="w-4 h-4" />
            <span>الجرد الشامل (يومي / أسبوعي / شهري / سنوي / مخصص + PDF)</span>
          </button>
          <button
            onClick={() => setActiveTab("DEBT_AGING")}
            className={`px-4 py-2 rounded-lg text-xs font-extrabold flex items-center gap-2 transition-all ${
              activeTab === "DEBT_AGING" ? "bg-nav text-white" : "text-muted hover:text-foreground"
            }`}
          >
            <Users className="w-4 h-4" />
            <span>مديونيات العملاء وحد الائتمان</span>
          </button>
        </div>

        {/* ============================================================
            TAB 1: MONTHLY INTERACTIVE CALENDAR
           ============================================================ */}
        {activeTab === "CALENDAR" && (
          <div className="space-y-6 print:hidden">
            {/* Month Controls */}
            <div className="bg-surface border border-border rounded-card p-5 shadow-card space-y-4">
              <div className="flex items-center justify-between flex-wrap gap-3">
                <h2 className="text-base font-extrabold flex items-center gap-2">
                  <CalendarIcon className="w-5 h-5 text-brand" />
                  <span>{ARABIC_MONTHS[calMonth]} {calYear}</span>
                </h2>
                <div className="flex items-center gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      if (calMonth === 0) { setCalMonth(11); setCalYear((y) => y - 1); }
                      else setCalMonth((m) => m - 1);
                    }}
                  >
                    <ChevronRight className="w-4 h-4" />
                    <span>الشهر السابق</span>
                  </Button>
                  <Button
                    size="sm"
                    variant="soft"
                    onClick={() => {
                      setCalYear(today.getFullYear());
                      setCalMonth(today.getMonth());
                      setSelectedDate(toYmd(today));
                    }}
                  >
                    اليوم
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      if (calMonth === 11) { setCalMonth(0); setCalYear((y) => y + 1); }
                      else setCalMonth((m) => m + 1);
                    }}
                  >
                    <span>الشهر التالي</span>
                    <ChevronLeft className="w-4 h-4" />
                  </Button>
                </div>
              </div>

              {/* 7-column Grid */}
              <div className="grid grid-cols-7 gap-2 text-center text-xs">
                {ARABIC_DAYS.map((d) => (
                  <div key={d} className="font-extrabold text-muted py-1.5 bg-gray-50 rounded-lg">{d}</div>
                ))}
                {calendarDays.map((cell, idx) => {
                  if (!cell.dateStr) return <div key={`empty-${idx}`} className="h-20 bg-gray-50/40 rounded-xl" />;
                  const stats = dailyActivityMap.get(cell.dateStr);
                  const isSel = cell.dateStr === selectedDate;
                  const hasAny = stats && (stats.salesCount + stats.purchCount + stats.resCount > 0 || stats.recTotal > 0 || stats.expTotal > 0);
                  return (
                    <button
                      key={cell.dateStr}
                      type="button"
                      onClick={() => setSelectedDate(cell.dateStr!)}
                      className={`h-24 p-2 rounded-xl border text-right flex flex-col justify-between transition-all ${
                        isSel
                          ? "border-brand bg-brand-soft ring-2 ring-brand/30"
                          : hasAny
                          ? "border-emerald-200 bg-emerald-50/30 hover:border-brand"
                          : "border-border bg-white hover:bg-gray-50"
                      }`}
                    >
                      <div className="flex justify-between items-center w-full">
                        <span className={`font-black text-sm ${isSel ? "text-brand-dark" : "text-foreground"}`}>{cell.dayNum}</span>
                        {stats && stats.salesCount > 0 && (
                          <span className="text-[10px] px-1.5 py-0.5 rounded bg-brand text-white font-bold">{stats.salesCount} فاتورة</span>
                        )}
                      </div>
                      <div className="text-[10px] space-y-0.5 w-full overflow-hidden">
                        {stats && stats.salesTotal > 0 && (
                          <div className="text-emerald-700 font-bold truncate">بيع: {Math.round(stats.salesTotal).toLocaleString()}</div>
                        )}
                        {stats && stats.purchCount > 0 && (
                          <div className="text-blue-700 font-bold truncate">توريد: {stats.purchCount}</div>
                        )}
                        {stats && stats.resCount > 0 && (
                          <div className="text-amber-700 font-bold truncate">حجز: {stats.resCount}</div>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Selected Day Details */}
            <div className="bg-surface border border-border rounded-card p-5 shadow-card space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b pb-3">
                <div>
                  <h3 className="text-base font-extrabold text-brand">تفاصيل كل ما حدث يوم: {selectedDate}</h3>
                  <p className="text-xs text-muted">
                    مقارنة باليوم السابق ({prevDateStr}): مبيعات اليوم {formatCurrency(selectedDayStats.salesTotal)} مقابل {formatCurrency(prevDayStats.salesTotal)} بالأمس
                  </p>
                </div>
                <div className="flex gap-1.5 flex-wrap">
                  {[
                    { key: "ALL", label: "الكل" },
                    { key: "SALES", label: `فواتير (${dayInvoices.length})` },
                    { key: "RESERVATIONS", label: `حجوزات (${dayReservations.length})` },
                    { key: "PURCHASES", label: `مشتريات (${dayPurchases.length})` },
                    { key: "FINANCE", label: `خزينة ومصروف (${dayReceipts.length + dayExpenses.length})` },
                  ].map((f) => (
                    <button
                      key={f.key}
                      onClick={() => setDayTypeFilter(f.key as any)}
                      className={`px-3 py-1 rounded-lg text-xs font-bold border ${
                        dayTypeFilter === f.key ? "bg-nav text-white border-nav" : "bg-gray-50 text-muted"
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                {(dayTypeFilter === "ALL" || dayTypeFilter === "SALES") && (
                  <div className="p-4 bg-gray-50 rounded-xl border space-y-2">
                    <h4 className="font-extrabold text-sm">فواتير البيع ({dayInvoices.length})</h4>
                    {dayInvoices.length === 0 ? <p className="text-muted">لا توجد فواتير في هذا اليوم.</p> : dayInvoices.map((i) => (
                      <Link key={i.id} href={`/sales/${i.id}`} className="flex justify-between p-2 bg-white rounded-lg border hover:border-brand">
                        <span className="font-bold">{i.invoice_number} — {i.customer?.name_ar || "نقدي"}</span>
                        <span className="font-black text-brand">{formatCurrency(Number(i.total_amount))}</span>
                      </Link>
                    ))}
                  </div>
                )}

                {(dayTypeFilter === "ALL" || dayTypeFilter === "RESERVATIONS") && (
                  <div className="p-4 bg-gray-50 rounded-xl border space-y-2">
                    <h4 className="font-extrabold text-sm flex items-center gap-1.5"><BookmarkCheck className="w-4 h-4 text-blue-600" /> الحجوزات الجديدة ({dayReservations.length})</h4>
                    {dayReservations.length === 0 ? <p className="text-muted">لا توجد حجوزات في هذا اليوم.</p> : dayReservations.map((r) => (
                      <Link key={r.id} href={`/reservations/${r.id}`} className="flex justify-between p-2 bg-white rounded-lg border hover:border-brand">
                        <span className="font-bold">{r.reservation_number} — {r.customer?.name_ar}</span>
                        <span className="font-black text-blue-700">{formatCurrency(Number(r.total_amount))}</span>
                      </Link>
                    ))}
                  </div>
                )}

                {(dayTypeFilter === "ALL" || dayTypeFilter === "PURCHASES") && (
                  <div className="p-4 bg-gray-50 rounded-xl border space-y-2">
                    <h4 className="font-extrabold text-sm">استلام المشتريات ({dayPurchases.length})</h4>
                    {dayPurchases.length === 0 ? <p className="text-muted">لا توجد توريدات في هذا اليوم.</p> : dayPurchases.map((p) => (
                      <div key={p.id} className="flex justify-between p-2 bg-white rounded-lg border">
                        <span className="font-bold">{p.receipt_number} — {p.supplier?.name_ar}</span>
                        <span className="text-muted">{(p.goods_receipt_lines || []).length} صنف</span>
                      </div>
                    ))}
                  </div>
                )}

                {(dayTypeFilter === "ALL" || dayTypeFilter === "FINANCE") && (
                  <div className="p-4 bg-gray-50 rounded-xl border space-y-2">
                    <h4 className="font-extrabold text-sm">المقبوضات والمصروفات ({dayReceipts.length + dayExpenses.length})</h4>
                    {dayReceipts.map((r) => (
                      <div key={r.id} className="flex justify-between p-2 bg-emerald-50 rounded-lg border border-emerald-200">
                        <span className="font-bold">قبض {r.receipt_number} ({r.customer?.name_ar || "عام"})</span>
                        <span className="font-black text-emerald-700">+{formatCurrency(Number(r.amount))}</span>
                      </div>
                    ))}
                    {dayExpenses.map((e) => (
                      <div key={e.id} className="flex justify-between p-2 bg-rose-50 rounded-lg border border-rose-200">
                        <span className="font-bold">مصروف ({e.category}): {e.notes || e.paid_to}</span>
                        <span className="font-black text-rose-700">-{formatCurrency(Number(e.amount))}</span>
                      </div>
                    ))}
                    {dayReceipts.length + dayExpenses.length === 0 && <p className="text-muted">لا توجد حركات خزينة مسجلة في هذا اليوم.</p>}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* ============================================================
            TAB 2: PERIOD INVENTORY AUDIT & PRO DATE-NAMED PDF EXPORT
           ============================================================ */}
        {activeTab === "AUDIT" && (
          <div className="space-y-6">
            {/* Period Controls (Hidden in Print) */}
            <div className="bg-surface border border-border rounded-card p-5 space-y-4 print:hidden">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap gap-2">
                  {([
                    { k: "DAILY", label: "جرد يومي" },
                    { k: "WEEKLY", label: "جرد أسبوعي" },
                    { k: "MONTHLY", label: "جرد شهري" },
                    { k: "YEARLY", label: "جرد سنوي" },
                    { k: "CUSTOM", label: "فترة مخصصة" },
                  ] as const).map((pt) => (
                    <button
                      key={pt.k}
                      onClick={() => setPeriodType(pt.k)}
                      className={`px-3.5 py-2 rounded-lg text-xs font-extrabold border ${
                        periodType === pt.k ? "bg-brand text-white border-brand" : "bg-gray-50 text-muted border-border"
                      }`}
                    >
                      {pt.label}
                    </button>
                  ))}
                </div>

                <div className="flex items-center gap-3 text-xs font-bold">
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input type="checkbox" checked={pdfIncludePrices} onChange={(e) => setPdfIncludePrices(e.target.checked)} />
                    <span>إظهار الأسعار والأرباح في الـ PDF</span>
                  </label>
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input type="checkbox" checked={pdfIncludeSignatures} onChange={(e) => setPdfIncludeSignatures(e.target.checked)} />
                    <span>مربع التوقيعات</span>
                  </label>
                </div>
              </div>

              {periodType === "CUSTOM" && (
                <div className="flex flex-wrap items-center gap-3 pt-2 border-t text-xs">
                  <div>
                    <label className="font-bold ml-2">من تاريخ:</label>
                    <input type="date" value={customStart} onChange={(e) => setCustomStart(e.target.value)} className="h-9 px-3 border rounded-lg font-bold" />
                  </div>
                  <div>
                    <label className="font-bold ml-2">إلى تاريخ:</label>
                    <input type="date" value={customEnd} onChange={(e) => setCustomEnd(e.target.value)} className="h-9 px-3 border rounded-lg font-bold" />
                  </div>
                </div>
              )}
            </div>

            {/* PRINTABLE PROFESSIONAL REPORT SHEET */}
            <div className="bg-white border border-gray-200 rounded-2xl p-6 md:p-8 shadow-sm print:border-none print:shadow-none print:p-2 space-y-6">
              {/* Official Pro PDF Header */}
              <div className="flex items-start justify-between border-b-2 border-brand pb-4">
                <div className="flex items-center gap-3">
                  <div className="w-12 h-12 rounded-xl bg-brand text-white flex items-center justify-center font-black text-2xl print:border print:border-brand">ش</div>
                  <div>
                    <h2 className="text-xl font-black text-gray-900">{org?.name_ar || "شركه شديد لتجارة مواد البناء"}</h2>
                    <p className="text-xs text-gray-500">{org?.settings?.address} | هاتف: {org?.settings?.hotline}</p>
                  </div>
                </div>
                <div className="text-left text-xs">
                  <strong className="text-base font-black text-brand block">{periodLabelAr}</strong>
                  <span className="text-gray-500 block">اسم الملف التلقائي: {pdfFileName}.pdf</span>
                  <span className="text-gray-500 block">تاريخ الاستخراج: {new Date().toLocaleString("ar-EG")}</span>
                </div>
              </div>

              {/* Financial KPI Summary Row (respects pdfIncludePrices in print too!) */}
              {pdfIncludePrices && (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div className="p-3.5 bg-gray-50 rounded-xl border">
                    <span className="text-[11px] text-gray-500 font-bold block">إجمالي المبيعات المعتمدة</span>
                    <strong className="text-base font-black text-gray-900">{formatCurrency(auditData.totalSales)}</strong>
                  </div>
                  <div className="p-3.5 bg-gray-50 rounded-xl border">
                    <span className="text-[11px] text-gray-500 font-bold block">صافي الربح التقديري</span>
                    <strong className="text-base font-black text-emerald-700">{formatCurrency(auditData.grossProfit)}</strong>
                  </div>
                  <div className="p-3.5 bg-gray-50 rounded-xl border">
                    <span className="text-[11px] text-gray-500 font-bold block">المقبوضات vs المصروفات</span>
                    <strong className="text-sm font-black text-blue-700">
                      +{formatCurrency(auditData.totalReceipts)} / -{formatCurrency(auditData.totalExpenses)}
                    </strong>
                  </div>
                  <div className="p-3.5 bg-gray-50 rounded-xl border">
                    <span className="text-[11px] text-gray-500 font-bold block">قيمة المخزون الختامي (تكلفة)</span>
                    <strong className="text-base font-black text-brand">{formatCurrency(auditData.totalStockCostValue)}</strong>
                  </div>
                </div>
              )}

              {/* Inventory Audit Table */}
              <div>
                <h3 className="text-sm font-extrabold mb-3">كشف حركة وأرصدة المخزون للفترة المحددة</h3>
                <div className="overflow-x-auto">
                  <table className="w-full text-right text-xs border-collapse">
                    <thead>
                      <tr className="bg-nav text-white print:bg-gray-200 print:text-black">
                        <th className="p-2.5">الصنف</th>
                        <th className="p-2.5 text-center">أول المدة</th>
                        <th className="p-2.5 text-center">الوارد (+)</th>
                        <th className="p-2.5 text-center">المنصرف (-)</th>
                        <th className="p-2.5 text-center">الفعلي الختامي</th>
                        <th className="p-2.5 text-center">محجوز عملاء</th>
                        {pdfIncludePrices && <th className="p-2.5 text-left">قيمة التكلفة</th>}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-200 border">
                      {auditData.lines.map((l) => (
                        <tr key={l.id}>
                          <td className="p-2.5 font-bold">{l.name} <span className="text-[10px] text-gray-500">({l.unit})</span></td>
                          <td className="p-2.5 text-center">{l.opening}</td>
                          <td className="p-2.5 text-center text-emerald-700 font-bold">+{l.inbound}</td>
                          <td className="p-2.5 text-center text-rose-600 font-bold">-{l.outbound}</td>
                          <td className="p-2.5 text-center font-black">{l.closing}</td>
                          <td className="p-2.5 text-center text-blue-700 font-bold">{l.reserved}</td>
                          {pdfIncludePrices && <td className="p-2.5 text-left font-bold">{formatCurrency(l.costValue)}</td>}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Signatures Block */}
              {pdfIncludeSignatures && (
                <div className="grid grid-cols-3 gap-6 pt-8 mt-6 border-t border-dashed border-gray-300 text-center text-xs font-bold">
                  <div>
                    <p className="text-gray-500 mb-8">توقيع أمين المخزن</p>
                    <div className="border-b border-gray-400 w-3/4 mx-auto"></div>
                  </div>
                  <div>
                    <p className="text-gray-500 mb-8">توقيع المحاسب / المراجع</p>
                    <div className="border-b border-gray-400 w-3/4 mx-auto"></div>
                  </div>
                  <div>
                    <p className="text-gray-500 mb-8">اعتماد المدير العام</p>
                    <div className="border-b border-gray-400 w-3/4 mx-auto"></div>
                  </div>
                </div>
              )}
            </div>

            {/* Saved Snapshots Archive List */}
            {snapshots.length > 0 && (
              <div className="bg-surface border border-border rounded-card p-5 space-y-2 print:hidden">
                <h3 className="text-sm font-extrabold">لقطات الجرد المحفوظة سابقاً</h3>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
                  {snapshots.map((s) => (
                    <div key={s.id} className="p-3 bg-gray-50 rounded-xl border space-y-1">
                      <strong className="block">{s.snapshot_title}</strong>
                      <span className="text-muted block">من {s.period_start} إلى {s.period_end}</span>
                      <span className="text-brand font-bold block">
                        قيمة المخزون: {formatCurrency(Number(s.summary_json?.totalStockCostValue || 0))}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {/* ============================================================
            TAB 3: LIVE DEBT AGING
           ============================================================ */}
        {activeTab === "DEBT_AGING" && (
          <div className="bg-surface border border-border rounded-card p-5 space-y-4">
            <h3 className="text-sm font-extrabold flex items-center gap-2">
              <TrendingUp className="w-4 h-4 text-brand" />
              <span>مديونيات العملاء وحدود الائتمان (من واقع القيود الفعلية)</span>
            </h3>
            <table className="w-full text-right text-xs border">
              <thead className="bg-gray-100">
                <tr>
                  <th className="p-2.5">العميل الرئيسي</th>
                  <th className="p-2.5">المديونية الحالية</th>
                  <th className="p-2.5">حد الائتمان</th>
                  <th className="p-2.5">الموقف</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {customers.map((c) => {
                  const bal = Number(c.current_balance || 0);
                  const limit = Number(c.credit_limit || 0);
                  const over = limit > 0 && bal > limit;
                  return (
                    <tr key={c.id}>
                      <td className="p-2.5 font-bold">{c.name_ar}</td>
                      <td className="p-2.5 font-black text-rose-600">{formatCurrency(bal)}</td>
                      <td className="p-2.5">{formatCurrency(limit)}</td>
                      <td className="p-2.5">
                        <span className={`px-2 py-0.5 rounded-full font-bold text-[11px] ${over ? "bg-rose-100 text-rose-700" : "bg-emerald-100 text-emerald-700"}`}>
                          {over ? "متجاوز الحد المسموح" : "ضمن الحد"}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </AppShell>
  );
}
