"use client";

import React, { useState } from "react";
import Link from "next/link";
import {
  Receipt,
  PlusCircle,
  Search,
  Printer,
  CheckCircle2,
  Clock,
  ShieldCheck,
  Eye,
  Edit3,
  XCircle,
  BookmarkCheck,
  QrCode,
} from "lucide-react";
import { AppShell } from "@/components/layout/app-shell";
import { StatCard } from "@/components/ui/stat-card";
import { Button } from "@/components/ui/button";
import { StatusBadge } from "@/components/ui/status-badge";
import { PanelDialog } from "@/components/ui/panel-dialog";
import { formatCurrency, formatDate } from "@/lib/utils";
import { approveSalesInvoice, cancelSalesInvoiceAction, cancelReservationAction } from "@/server/actions/sales";
import { createClient } from "@/lib/supabase/client";
import { useInstantQuery } from "@/lib/cache/use-instant-query";
import { useShell } from "@/components/layout/shell-context";
import { hasPermission } from "@/lib/auth/permissions";

interface InvoiceRow {
  id: string;
  invoice_number: string;
  customer_name: string;
  sub_customer_name?: string;
  invoice_date: string;
  warehouse_name: string;
  subtotal: number;
  discount_amount: number;
  freight_charge: number;
  total_amount: number;
  returned_amount?: number;
  net_total_amount?: number;
  paid_amount: number;
  remaining_balance: number;
  payment_type: "CASH" | "CREDIT" | "SPLIT";
  status: string;
  is_direct_dropship?: boolean;
}

interface ReservationRow {
  id: string;
  reservation_number: string;
  qr_token: string;
  customer_name: string;
  sub_customer_name?: string;
  reservation_date: string;
  warehouse_name: string;
  total_amount: number;
  paid_amount: number;
  remaining_amount: number;
  status: string;
}

interface SalesPageData {
  invoices: InvoiceRow[];
  reservations: ReservationRow[];
  canEditInvoices: boolean;
}

export default function SalesPage() {
  const [activeMainTab, setActiveMainTab] = useState<"INVOICES" | "RESERVATIONS">("INVOICES");
  const [activeFilter, setActiveFilter] = useState<string>("ALL");
  const [searchQuery, setSearchQuery] = useState("");
  const [visibleInvoiceCount, setVisibleInvoiceCount] = useState(8);
  const [visibleReservationCount, setVisibleReservationCount] = useState(8);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [cancelInvoiceTarget, setCancelInvoiceTarget] = useState<InvoiceRow | null>(null);
  const [cancelInvoiceReason, setCancelInvoiceReason] = useState("");
  const [cancelInvoiceRefundCash, setCancelInvoiceRefundCash] = useState(false);
  const [cancelInvoiceReasonError, setCancelInvoiceReasonError] = useState("");
  const [cancelInvoiceActionError, setCancelInvoiceActionError] = useState("");
  const [cancelInvoiceLoading, setCancelInvoiceLoading] = useState(false);
  const [cancelResTarget, setCancelResTarget] = useState<ReservationRow | null>(null);
  const [cancelResReason, setCancelResReason] = useState("");
  const [cancelResRefundCash, setCancelResRefundCash] = useState(false);
  const [cancelResReasonError, setCancelResReasonError] = useState("");
  const [cancelResActionError, setCancelResActionError] = useState("");
  const [cancelResLoading, setCancelResLoading] = useState(false);
  const [fromDate, setFromDate] = useState(() => {
    const date = new Date();
    date.setDate(date.getDate() - 89);
    return date.toISOString().slice(0, 10);
  });
  const [toDate, setToDate] = useState(() => new Date().toISOString().slice(0, 10));

  const { userAccess } = useShell();
  const canProcessReturn = hasPermission(userAccess?.roleCode || "", userAccess?.permissions, "sales_return_approve");

  const { data, loading, refresh } = useInstantQuery<SalesPageData>({
    key: `page:sales:${fromDate}:${toDate}`,
    tables: ["sales_invoices", "sales_invoice_lines", "reservations", "reservation_lines", "customers", "warehouses"],
    initialData: { invoices: [], reservations: [], canEditInvoices: false },
    fetcher: async () => {
      const supabase = createClient();
      const { data: { user } } = await supabase.auth.getUser();
      let canEdit = false;
      if (user) {
        const { data: profile } = await supabase.from("profiles").select("role_code").eq("id", user.id).maybeSingle();
        canEdit = profile?.role_code === "ADMIN";
      }

      const [invoiceResult, { data: resData }, { data: returnRows }] = await Promise.all([
        supabase
          .from("sales_invoices")
          .select(
            "id, invoice_number, invoice_date, status, payment_type, subtotal, discount_amount, freight_charge, total_amount, paid_amount, remaining_balance, is_direct_dropship, customer_name_snap, sub_customer_name_snap, warehouse_name_snap"
          )
          .gte("invoice_date", fromDate)
          .lte("invoice_date", toDate)
          .order("invoice_date", { ascending: false })
          .limit(200),
        supabase
          .from("reservations")
          .select("id, reservation_number, qr_token, reservation_date, total_amount, paid_amount, remaining_amount, status, customers!reservations_customer_id_fkey(name_ar), sub_customer:customers!reservations_sub_customer_id_fkey(name_ar), warehouses(name_ar)")
          .gte("reservation_date", fromDate)
          .lte("reservation_date", toDate)
          .order("reservation_date", { ascending: false })
          .limit(200),
        supabase
          .from("sales_returns")
          .select("original_invoice_id, total_refund_amount, refund_method, status")
          .neq("status", "VOIDED"),
      ]);
      const returnsByInv = new Map<string, { total: number; creditTotal: number }>();
      (returnRows || []).forEach((r: any) => {
        const cur = returnsByInv.get(r.original_invoice_id) || { total: 0, creditTotal: 0 };
        const amt = Number(r.total_refund_amount || 0);
        cur.total += amt;
        if (r.refund_method === "CREDIT") cur.creditTotal += amt;
        returnsByInv.set(r.original_invoice_id, cur);
      });
      let invData: any[] | null = invoiceResult.data;
      if (invoiceResult.error) {
        const { data: legacyInvoices } = await supabase
          .from("sales_invoices")
          .select(
            "id, invoice_number, invoice_date, status, payment_type, subtotal, discount_amount, freight_charge, total_amount, paid_amount, remaining_balance, is_direct_dropship, customer:customers!sales_invoices_customer_id_fkey(name_ar), sub_customer:customers!sales_invoices_sub_customer_id_fkey(name_ar), warehouses(name_ar)"
          )
          .gte("invoice_date", fromDate)
          .lte("invoice_date", toDate)
          .order("invoice_date", { ascending: false })
          .limit(200);
        invData = legacyInvoices;
      }

      return {
        canEditInvoices: canEdit,
        invoices: (invData || []).map((inv: any) => {
          const retInfo = returnsByInv.get(inv.id) || { total: 0, creditTotal: 0 };
          const origTotal = Number(inv.total_amount || 0);
          const paid = Number(inv.paid_amount || 0);
          return {
            id: inv.id,
            invoice_number: inv.invoice_number,
            customer_name: inv.customer_name_snap || inv.customer?.name_ar || "عميل نقدي عام",
            sub_customer_name: inv.sub_customer_name_snap || inv.sub_customer?.name_ar || undefined,
            invoice_date: inv.invoice_date,
            warehouse_name: inv.warehouse_name_snap || inv.warehouses?.name_ar || "-",
            subtotal: Number(inv.subtotal || 0),
            discount_amount: Number(inv.discount_amount || 0),
            freight_charge: Number(inv.freight_charge || 0),
            total_amount: origTotal,
            returned_amount: retInfo.total,
            net_total_amount: Math.max(0, origTotal - retInfo.total),
            paid_amount: paid,
            remaining_balance: inv.status === "CANCELLED" ? 0 : Math.max(0, origTotal - paid - retInfo.creditTotal),
            payment_type: inv.payment_type,
            status: inv.status,
            is_direct_dropship: Boolean(inv.is_direct_dropship),
          };
        }),
        reservations: (resData || []).map((r: any) => ({
          id: r.id,
          reservation_number: r.reservation_number,
          qr_token: r.qr_token,
          customer_name: r.customers?.name_ar || "عميل",
          sub_customer_name: r.sub_customer?.name_ar || undefined,
          reservation_date: r.reservation_date,
          warehouse_name: r.warehouses?.name_ar || "-",
          total_amount: Number(r.total_amount || 0),
          paid_amount: Number(r.paid_amount || 0),
          remaining_amount: r.status === "CANCELLED" ? 0 : Number(r.remaining_amount || 0),
          status: r.status,
        })),
      };
    },
  });

  const { invoices, reservations, canEditInvoices } = data;
  const loadData = async (silent = true) => refresh(silent);

  const filteredInvoices = invoices.filter((inv) => {
    const matchesFilter = activeFilter === "ALL" || inv.status === activeFilter;
    const matchesSearch =
      !searchQuery.trim() ||
      inv.invoice_number.toLowerCase().includes(searchQuery.toLowerCase()) ||
      inv.customer_name.toLowerCase().includes(searchQuery.toLowerCase()) ||
      (inv.sub_customer_name || "").toLowerCase().includes(searchQuery.toLowerCase());
    return matchesFilter && matchesSearch;
  });

  const filteredReservations = reservations.filter((r) => {
    const q = searchQuery.toLowerCase();
    return !q || r.reservation_number.toLowerCase().includes(q) || r.customer_name.toLowerCase().includes(q);
  });

  React.useEffect(() => {
    setVisibleInvoiceCount(8);
    setVisibleReservationCount(8);
  }, [activeFilter, activeMainTab, fromDate, searchQuery, toDate]);

  const handleApproveInvoice = async (inv: InvoiceRow) => {
    if (!confirm(`هل أنت متأكد من اعتماد الفاتورة رقم ${inv.invoice_number} وخصم المخزون؟`)) return;
    setBusyId(inv.id);
    try {
      const result = await approveSalesInvoice(inv.id);
      if (!result.success) {
        alert(result.error || "فشل اعتماد الفاتورة");
        return;
      }
      await loadData();
      alert(`تم اعتماد الفاتورة ${inv.invoice_number} بنجاح!`);
    } catch (e: any) {
      alert(e.message || "فشل اعتماد الفاتورة");
    } finally {
      setBusyId(null);
    }
  };

  const handleCancelInvoice = async (inv: InvoiceRow) => {
    setCancelInvoiceTarget(inv);
    setCancelInvoiceReason("");
    setCancelInvoiceRefundCash(false);
    setCancelInvoiceReasonError("");
    setCancelInvoiceActionError("");
  };

  const submitCancelInvoice = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!cancelInvoiceTarget) return;
    const reason = cancelInvoiceReason.trim();
    if (reason.length < 3) {
      setCancelInvoiceReasonError("اكتب سبب الإلغاء في ثلاثة أحرف على الأقل.");
      document.getElementById("sales-cancel-reason")?.focus();
      return;
    }
    setCancelInvoiceLoading(true);
    setCancelInvoiceReasonError("");
    setCancelInvoiceActionError("");
    setBusyId(cancelInvoiceTarget.id);
    try {
      const result = await cancelSalesInvoiceAction({
        invoiceId: cancelInvoiceTarget.id,
        reason,
        refundCash: cancelInvoiceRefundCash,
      });
      if (!result.success) throw new Error(result.message);
      await loadData();
      setCancelInvoiceTarget(null);
    } catch (error) {
      setCancelInvoiceActionError(error instanceof Error ? error.message : "تعذر إلغاء الفاتورة.");
    } finally {
      setBusyId(null);
      setCancelInvoiceLoading(false);
    }
  };

  const handleCancelReservation = (r: ReservationRow) => {
    setCancelResTarget(r);
    setCancelResReason("");
    setCancelResRefundCash(false);
    setCancelResReasonError("");
    setCancelResActionError("");
  };

  const submitCancelReservation = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!cancelResTarget) return;
    const trimmedReason = cancelResReason.trim();
    if (trimmedReason.length < 3) {
      setCancelResReasonError("أدخل سبب إلغاء الحجز في ثلاثة أحرف على الأقل.");
      return;
    }
    const refundMode: "CREDIT_CUSTOMER" | "REFUND_CASH" | "NONE" =
      cancelResTarget.paid_amount > 0
        ? (cancelResRefundCash ? "REFUND_CASH" : "CREDIT_CUSTOMER")
        : "NONE";
    setBusyId(cancelResTarget.id);
    setCancelResLoading(true);
    setCancelResActionError("");
    try {
      const res = await cancelReservationAction({
        reservationId: cancelResTarget.id,
        reason: trimmedReason,
        refundMode,
      });
      if (!res.success) {
        setCancelResActionError(res.message);
        return;
      }
      await loadData(true);
      setCancelResTarget(null);
    } catch (error) {
      setCancelResActionError(error instanceof Error ? error.message : "تعذر إلغاء الحجز.");
    } finally {
      setBusyId(null);
      setCancelResLoading(false);
    }
  };

  const totalSalesApproved = invoices
    .filter((i) => ["APPROVED", "COMPLETED"].includes(i.status))
    .reduce((sum, i) => sum + i.total_amount, 0);
  const totalReceivables = invoices
    .filter((i) => ["APPROVED", "COMPLETED"].includes(i.status))
    .reduce((sum, i) => sum + i.remaining_balance, 0);

  return (
    <AppShell title="المبيعات والحجوزات والفواتير" breadcrumb="المبيعات والفواتير">
      <div className="space-y-6">
        {/* Header */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h1 className="text-xl md:text-2xl font-extrabold text-foreground flex items-center gap-2">
              <Receipt className="w-6 h-6 text-brand" />
              <span>إدارة المبيعات والفواتير والحجوزات</span>
            </h1>
            <p className="text-xs text-muted mt-1">
              إنشاء وتعديل وإلغاء الفواتير، متابعة حجوزات العملاء بدون خصم مسبق للمخزون، وطباعة QR Code
            </p>
          </div>
          <Link href="/sales/new">
            <Button variant="default" size="default" className="gap-2">
              <PlusCircle className="w-4 h-4" />
              <span>فاتورة بيع أو حجز جديد</span>
            </Button>
          </Link>
        </div>

        {/* KPIs */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <StatCard title="إجمالي المبيعات المعتمدة" value={formatCurrency(totalSalesApproved)} icon={<Receipt className="w-5 h-5 text-brand" />} onClick={() => { setActiveMainTab("INVOICES"); setActiveFilter("APPROVED"); }} />
          <StatCard title="أرصدة آجلة مستحقة" value={formatCurrency(totalReceivables)} icon={<Clock className="w-5 h-5 text-status-amber" />} href="/customers" />
          <StatCard title="حجوزات العملاء النشطة" value={reservations.filter((r) => ["RESERVED", "PARTIAL_DELIVERY"].includes(r.status)).length} icon={<BookmarkCheck className="w-5 h-5 text-blue-600" />} onClick={() => setActiveMainTab("RESERVATIONS")} />
          <StatCard title="فواتير مسودة بانتظار الاعتماد" value={invoices.filter((i) => i.status === "DRAFT").length} icon={<ShieldCheck className="w-5 h-5 text-status-green" />} onClick={() => { setActiveMainTab("INVOICES"); setActiveFilter("DRAFT"); }} />
        </div>

        {/* Main Tabs */}
        <section aria-labelledby="sales-filter-heading" className="space-y-3">
          <h2 id="sales-filter-heading" className="text-sm font-extrabold text-foreground">البحث وتصفية المبيعات والحجوزات</h2>
          <div className="flex items-center justify-between flex-wrap gap-3">
          <div className="flex bg-surface border border-border rounded-xl p-1 gap-1 shadow-xs">
            <button
              onClick={() => setActiveMainTab("INVOICES")}
              className={`px-4 py-2 rounded-lg text-xs font-extrabold transition-all ${
                activeMainTab === "INVOICES" ? "bg-brand text-white" : "text-muted hover:text-foreground"
              }`}
            >
              فواتير المبيعات ({invoices.length})
            </button>
            <button
              onClick={() => setActiveMainTab("RESERVATIONS")}
              className={`px-4 py-2 rounded-lg text-xs font-extrabold transition-all ${
                activeMainTab === "RESERVATIONS" ? "bg-nav text-white" : "text-muted hover:text-foreground"
              }`}
            >
              الحجوزات بـ QR ({reservations.length})
            </button>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <label className="text-[11px] text-muted font-bold">
              من
              <input
                type="date"
                value={fromDate}
                onChange={(event) => setFromDate(event.target.value)}
                className="block h-9 mt-1 px-2 border border-border rounded-lg bg-surface text-xs"
              />
            </label>
            <label className="text-[11px] text-muted font-bold">
              إلى
              <input
                type="date"
                value={toDate}
                onChange={(event) => setToDate(event.target.value)}
                className="block h-9 mt-1 px-2 border border-border rounded-lg bg-surface text-xs"
              />
            </label>
            <div className="relative flex-1 min-w-[220px] max-w-md mt-4">
              <Search className="w-4 h-4 text-muted absolute right-3 top-2.5" />
              <input
                type="text"
                placeholder="ابحث برقم الفاتورة / الحجز أو اسم العميل..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full h-9 pr-9 pl-3 bg-surface border border-border rounded-element text-xs outline-none focus:border-brand"
              />
            </div>
          </div>
          </div>
        </section>

        {activeMainTab === "INVOICES" ? (
          <section aria-labelledby="sales-invoices-heading" className="space-y-3">
            <h2 id="sales-invoices-heading" className="text-sm font-extrabold text-foreground">فواتير المبيعات</h2>
            <div className="space-y-3">
            <div className="flex flex-wrap gap-2">
              {[
                { key: "ALL", label: "الكل" },
                { key: "APPROVED", label: "معتمدة" },
                { key: "DRAFT", label: "مسودة" },
                { key: "CANCELLED", label: "ملغاة" },
              ].map((tab) => (
                <button
                  key={tab.key}
                  onClick={() => setActiveFilter(tab.key)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold border ${
                    activeFilter === tab.key ? "bg-brand-soft border-brand text-brand-dark" : "bg-surface border-border text-muted"
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div className="space-y-3 md:hidden">
              {loading ? (
                <p className="rounded-card border border-border bg-surface p-8 text-center text-muted">جاري تحميل الفواتير...</p>
              ) : filteredInvoices.length === 0 ? (
                <p className="rounded-card border border-border bg-surface p-8 text-center text-muted">لا توجد فواتير مطابقة للبحث</p>
              ) : filteredInvoices.slice(0, visibleInvoiceCount).map((inv) => (
                <article key={inv.id} className="rounded-card border border-border bg-surface p-4 shadow-card">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <Link href={`/sales/${inv.id}`} className="font-extrabold text-brand hover:underline">
                        {inv.invoice_number}
                      </Link>
                      <p className="mt-1 truncate text-sm font-bold text-foreground">{inv.customer_name}</p>
                    </div>
                    <StatusBadge
                      variant={
                        inv.status === "APPROVED" || inv.status === "COMPLETED"
                          ? "green"
                          : inv.status === "CANCELLED"
                          ? "red"
                          : "amber"
                      }
                    >
                      {inv.status === "APPROVED" ? "معتمدة" : inv.status === "COMPLETED" ? "مكتملة" : inv.status === "DRAFT" ? "مسودة" : inv.status === "CANCELLED" ? "ملغاة" : "غير معروفة"}
                    </StatusBadge>
                  </div>
                  <div className="mt-3 flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-muted">
                    <span>{formatDate(inv.invoice_date)}</span>
                    <span>{inv.warehouse_name}</span>
                    {inv.is_direct_dropship && <span className="font-bold text-blue-600">شحن مباشر</span>}
                  </div>
                  {inv.sub_customer_name && (
                    <p className="mt-1 text-[11px] text-muted">المستلم: {inv.sub_customer_name}</p>
                  )}
                  <div className="mt-3 grid grid-cols-2 gap-3 rounded-lg bg-[#f8fafc] p-3">
                    <div>
                      <span className="block text-[10px] text-muted">إجمالي الفاتورة</span>
                      <strong className="mt-0.5 block text-sm">{formatCurrency(inv.total_amount)}</strong>
                    </div>
                    <div>
                      <span className="block text-[10px] text-muted">المدفوع</span>
                      <strong className="mt-0.5 block text-sm text-emerald-700">{formatCurrency(inv.paid_amount)}</strong>
                    </div>
                    {inv.remaining_balance > 0 && (
                      <div className="col-span-2 border-t border-border pt-2">
                        <span className="text-[10px] text-muted">المتبقي: </span>
                        <strong className="text-rose-600">{formatCurrency(inv.remaining_balance)}</strong>
                      </div>
                    )}
                  </div>
                  <div className="mt-3 flex flex-wrap gap-2">
                    <Link href={`/sales/${inv.id}`}>
                      <Button variant="outline" size="sm" className="gap-1.5" aria-label={`عرض الفاتورة ${inv.invoice_number}`}>
                        <Eye className="h-3.5 w-3.5" />
                        <span>عرض {inv.invoice_number}</span>
                      </Button>
                    </Link>
                    {canEditInvoices && inv.status !== "CANCELLED" && (
                      <Link href={`/sales/${inv.id}/edit`}>
                        <Button variant="soft" size="sm" className="gap-1.5">
                          <Edit3 className="h-3.5 w-3.5" />
                          <span>تعديل</span>
                        </Button>
                      </Link>
                    )}
                    {inv.status === "DRAFT" && (
                      <Button
                        variant="default"
                        size="sm"
                        disabled={busyId === inv.id}
                        onClick={() => handleApproveInvoice(inv)}
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        <span>اعتماد</span>
                      </Button>
                    )}
                    {inv.status === "DRAFT" && (
                      <Button
                        variant="destructive"
                        size="sm"
                        disabled={busyId === inv.id}
                        onClick={() => handleCancelInvoice(inv)}
                        aria-label={`إلغاء الفاتورة ${inv.invoice_number}`}
                      >
                        <XCircle className="h-3.5 w-3.5" />
                      </Button>
                    )}
                    {inv.status === "APPROVED" && (canProcessReturn ? (
                      <Link href={`/returns?invoiceId=${inv.id}`}>
                        <Button variant="outline" size="sm" aria-label={`تسجيل مرتجع للفاتورة ${inv.invoice_number}`}>
                          <span>تسجيل مرتجع {inv.invoice_number}</span>
                        </Button>
                      </Link>
                    ) : (
                      <Button variant="outline" size="sm" disabled title="لا توجد صلاحية اعتماد مرتجعات المبيعات" aria-label={`لا توجد صلاحية لتسجيل مرتجع للفاتورة ${inv.invoice_number}`}>
                        <span>مرتجع {inv.invoice_number} — غير مصرح</span>
                      </Button>
                    ))}
                  </div>
                </article>
              ))}
              {filteredInvoices.length > visibleInvoiceCount && (
                <Button
                  type="button"
                  variant="outline"
                  className="w-full"
                  onClick={() => setVisibleInvoiceCount((count) => count + 8)}
                >
                  عرض {Math.min(8, filteredInvoices.length - visibleInvoiceCount)} فاتورة إضافية
                </Button>
              )}
            </div>

            <div role="region" aria-label="قائمة فواتير المبيعات" tabIndex={0} className="hidden rounded-card border border-border bg-surface shadow-card focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand md:block md:overflow-x-auto">
              <table className="w-full min-w-[900px] text-right text-xs">
                <thead className="bg-[#f8fafc] border-b border-border text-muted">
                  <tr>
                    <th className="p-3.5 font-extrabold">رقم الفاتورة</th>
                    <th className="p-3.5 font-extrabold">العميل</th>
                    <th className="p-3.5 font-extrabold">المخزن</th>
                    <th className="p-3.5 font-extrabold">التاريخ</th>
                    <th className="p-3.5 font-extrabold">الإجمالي</th>
                    <th className="p-3.5 font-extrabold">المدفوع / المتبقي</th>
                    <th className="p-3.5 font-extrabold">الحالة</th>
                    <th className="p-3.5 text-center font-extrabold">إجراءات</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/70">
                  {loading ? (
                    <tr><td colSpan={8} className="p-8 text-center text-muted">جاري تحميل الفواتير...</td></tr>
                  ) : filteredInvoices.length === 0 ? (
                    <tr><td colSpan={8} className="p-8 text-center text-muted">لا توجد فواتير مطابقة للبحث</td></tr>
                  ) : (
                    filteredInvoices.map((inv) => (
                      <tr key={inv.id} className="hover:bg-[#fafbfd]">
                        <td className="p-3.5 font-extrabold text-brand">
                          <Link href={`/sales/${inv.id}`} className="hover:underline">
                            {inv.invoice_number}
                          </Link>
                          {inv.is_direct_dropship && (
                            <span className="block text-[10px] text-blue-600 font-bold">شحن مباشر</span>
                          )}
                        </td>
                        <td className="p-3.5 font-bold text-foreground">
                          {inv.customer_name}
                          {inv.sub_customer_name && (
                            <span className="block text-[11px] font-extrabold text-brand-dark">الحساب الفرعي: {inv.sub_customer_name}</span>
                          )}
                        </td>
                        <td className="p-3.5 text-muted">{inv.warehouse_name}</td>
                        <td className="p-3.5 text-muted">{formatDate(inv.invoice_date)}</td>
                        <td className="p-3.5 font-extrabold">
                          {formatCurrency(inv.net_total_amount ?? inv.total_amount)}
                          {Number(inv.returned_amount || 0) > 0 && (
                            <span className="block text-[10px] font-bold text-amber-700">
                              أصل: {formatCurrency(inv.total_amount)} · مرتجع: {formatCurrency(Number(inv.returned_amount || 0))}
                            </span>
                          )}
                        </td>
                        <td className="p-3.5">
                          <span className="text-emerald-700 font-bold block">{formatCurrency(inv.paid_amount)}</span>
                          {inv.remaining_balance > 0 && (
                            <span className="text-rose-600 text-[10px] font-bold">متبقي: {formatCurrency(inv.remaining_balance)}</span>
                          )}
                        </td>
                        <td className="p-3.5">
                          <StatusBadge
                            variant={
                              inv.status === "APPROVED" || inv.status === "COMPLETED"
                                ? "green"
                                : inv.status === "CANCELLED"
                                ? "red"
                                : "amber"
                            }
                          >
                            {inv.status === "APPROVED" ? "معتمدة" : inv.status === "COMPLETED" ? "مكتملة" : inv.status === "DRAFT" ? "مسودة" : inv.status === "CANCELLED" ? "ملغاة" : "غير معروفة"}
                          </StatusBadge>
                        </td>
                        <td className="p-3.5">
                          <div className="flex items-center justify-center gap-1.5">
                            <Link href={`/sales/${inv.id}`}>
                              <Button variant="outline" size="sm" title="عرض وطباعة" aria-label={`عرض وطباعة الفاتورة ${inv.invoice_number}`}>
                                <Eye className="w-3.5 h-3.5" />
                              </Button>
                            </Link>
                            {canEditInvoices && inv.status !== "CANCELLED" && (
                              <Link href={`/sales/${inv.id}/edit`}>
                                <Button variant="soft" size="sm" title="تعديل الفاتورة" aria-label={`تعديل الفاتورة ${inv.invoice_number}`}>
                                  <Edit3 className="w-3.5 h-3.5" />
                                </Button>
                              </Link>
                            )}
                            {inv.status === "DRAFT" && (
                              <Button
                                variant="default"
                                size="sm"
                                disabled={busyId === inv.id}
                                onClick={() => handleApproveInvoice(inv)}
                              >
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                <span>اعتماد</span>
                              </Button>
                            )}
                            {inv.status === "DRAFT" && (
                              <Button
                                variant="destructive"
                                size="sm"
                                disabled={busyId === inv.id}
                                onClick={() => handleCancelInvoice(inv)}
                                title="إلغاء الفاتورة"
                              >
                                <XCircle className="w-3.5 h-3.5" />
                              </Button>
                            )}
                            {inv.status === "APPROVED" && (canProcessReturn ? (
                              <Link href={`/returns?invoiceId=${inv.id}`}>
                                <Button variant="outline" size="sm" aria-label={`تسجيل مرتجع للفاتورة ${inv.invoice_number}`}>
                                  <span>مرتجع {inv.invoice_number}</span>
                                </Button>
                              </Link>
                            ) : (
                              <Button variant="outline" size="sm" disabled title="لا توجد صلاحية اعتماد مرتجعات المبيعات" aria-label={`لا توجد صلاحية لتسجيل مرتجع للفاتورة ${inv.invoice_number}`}>
                                <span>مرتجع {inv.invoice_number} — غير مصرح</span>
                              </Button>
                            ))}
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
          </section>
        ) : (
          <section aria-labelledby="sales-reservations-heading" className="space-y-3">
            <h2 id="sales-reservations-heading" className="text-sm font-extrabold text-foreground">حجوزات المبيعات</h2>
          {/* RESERVATIONS TABLE */}
          <div className="space-y-3 md:hidden">
            {filteredReservations.length === 0 ? (
              <p className="rounded-card border border-border bg-surface p-8 text-center text-muted">لا توجد حجوزات مسجلة بعد</p>
            ) : filteredReservations.slice(0, visibleReservationCount).map((res) => (
              <article key={res.id} className="rounded-card border border-border bg-surface p-4 shadow-card">
                <div className="flex items-start justify-between gap-3">
                  <Link href={`/reservations/${res.id}`} className="flex min-w-0 items-center gap-1 font-extrabold text-nav hover:underline">
                    <QrCode className="h-4 w-4 shrink-0 text-brand" />
                    <span className="truncate">{res.reservation_number}</span>
                  </Link>
                  <StatusBadge
                    variant={res.status === "COMPLETED" ? "green" : res.status === "CANCELLED" ? "red" : "amber"}
                  >
                    {res.status === "RESERVED" ? "محجوز" : res.status === "PARTIAL_DELIVERY" ? "صرف جزئي" : res.status === "COMPLETED" ? "تم الصرف" : "ملغي"}
                  </StatusBadge>
                </div>
                <p className="mt-2 truncate text-sm font-bold">{res.customer_name}</p>
                <div className="mt-1 flex flex-wrap gap-x-3 text-[11px] text-muted">
                  <span>{formatDate(res.reservation_date)}</span>
                  <span>{res.warehouse_name}</span>
                </div>
                <div className="mt-3 grid grid-cols-2 gap-3 rounded-lg bg-[#f8fafc] p-3">
                  <div>
                    <span className="block text-[10px] text-muted">قيمة الحجز</span>
                    <strong className="mt-0.5 block text-sm">{formatCurrency(res.total_amount)}</strong>
                  </div>
                  <div>
                    <span className="block text-[10px] text-muted">المدفوع</span>
                    <strong className="mt-0.5 block text-sm text-emerald-700">{formatCurrency(res.paid_amount)}</strong>
                  </div>
                  <div className="col-span-2 border-t border-border pt-2">
                    <span className="text-[10px] text-muted">المتبقي: </span>
                    <strong className="text-rose-600">{formatCurrency(res.remaining_amount)}</strong>
                  </div>
                </div>
                <div className="mt-3 flex flex-wrap gap-2">
                  <Link href={`/reservations/${res.id}`}>
                    <Button variant="default" size="sm" className="gap-1.5">
                      <Printer className="h-3.5 w-3.5" />
                      <span>إيصال QR / صرف</span>
                    </Button>
                  </Link>
                  {res.status !== "CANCELLED" && res.status !== "COMPLETED" && (
                    <Button
                      variant="destructive"
                      size="sm"
                      disabled={busyId === res.id}
                      onClick={() => handleCancelReservation(res)}
                      aria-label={`إلغاء الحجز ${res.reservation_number}`}
                    >
                      <XCircle className="h-3.5 w-3.5" />
                    </Button>
                  )}
                </div>
              </article>
            ))}
            {filteredReservations.length > visibleReservationCount && (
              <Button
                type="button"
                variant="outline"
                className="w-full"
                onClick={() => setVisibleReservationCount((count) => count + 8)}
              >
                عرض {Math.min(8, filteredReservations.length - visibleReservationCount)} حجز إضافي
              </Button>
            )}
          </div>

          <div className="hidden rounded-card border border-border bg-surface shadow-card md:block md:overflow-x-auto">
            <table className="w-full text-right text-xs">
              <thead className="bg-[#f8fafc] border-b border-border text-muted">
                <tr>
                  <th className="p-3.5 font-extrabold">رقم الحجز</th>
                  <th className="p-3.5 font-extrabold">العميل</th>
                  <th className="p-3.5 font-extrabold">المخزن</th>
                  <th className="p-3.5 font-extrabold">تاريخ الحجز</th>
                  <th className="p-3.5 font-extrabold">قيمة الحجز</th>
                  <th className="p-3.5 font-extrabold">المدفوع / المتبقي</th>
                  <th className="p-3.5 font-extrabold">الحالة</th>
                  <th className="p-3.5 font-extrabold text-center">إجراءات (QR وصرف)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/70">
                {filteredReservations.length === 0 ? (
                  <tr><td colSpan={8} className="p-8 text-center text-muted">لا توجد حجوزات مسجلة بعد</td></tr>
                ) : (
                  filteredReservations.map((res) => (
                    <tr key={res.id} className="hover:bg-[#fafbfd]">
                      <td className="p-3.5 font-extrabold text-nav">
                        <Link href={`/reservations/${res.id}`} className="hover:underline flex items-center gap-1">
                          <QrCode className="w-3.5 h-3.5 text-brand" />
                          <span>{res.reservation_number}</span>
                        </Link>
                      </td>
                      <td className="p-3.5 font-bold">
                        {res.customer_name}
                        {(res as any).sub_customer_name && (
                          <span className="block text-[11px] font-extrabold text-brand-dark">الحساب الفرعي: {(res as any).sub_customer_name}</span>
                        )}
                      </td>
                      <td className="p-3.5 text-muted">{res.warehouse_name}</td>
                      <td className="p-3.5 text-muted">{formatDate(res.reservation_date)}</td>
                      <td className="p-3.5 font-extrabold">{formatCurrency(res.total_amount)}</td>
                      <td className="p-3.5">
                        <span className="text-emerald-700 font-bold block">{formatCurrency(res.paid_amount)}</span>
                        <span className="text-rose-600 text-[10px] font-bold">متبقي: {formatCurrency(res.remaining_amount)}</span>
                      </td>
                      <td className="p-3.5">
                        <StatusBadge
                          variant={
                            res.status === "COMPLETED"
                              ? "green"
                              : res.status === "CANCELLED"
                              ? "red"
                              : "amber"
                          }
                        >
                          {res.status === "RESERVED"
                            ? "محجوز (لم يخصم)"
                            : res.status === "PARTIAL_DELIVERY"
                            ? "صرف جزئي"
                            : res.status === "COMPLETED"
                            ? "تم الصرف بالكامل"
                            : "ملغي"}
                        </StatusBadge>
                      </td>
                      <td className="p-3.5">
                        <div className="flex items-center justify-center gap-1.5">
                          <Link href={`/reservations/${res.id}`}>
                            <Button variant="default" size="sm">
                              <Printer className="w-3.5 h-3.5" />
                              <span>إيصال QR / صرف</span>
                            </Button>
                          </Link>
                          {res.status !== "CANCELLED" && res.status !== "COMPLETED" && (
                            <Button
                              variant="destructive"
                              size="sm"
                              disabled={busyId === res.id}
                              onClick={() => handleCancelReservation(res)}
                              aria-label={`إلغاء الحجز ${res.reservation_number}`}
                            >
                              <XCircle className="w-3.5 h-3.5" />
                            </Button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
          </section>
        )}
      </div>

      {cancelInvoiceTarget && (
        <PanelDialog
          ariaLabel={`إلغاء مسودة الفاتورة ${cancelInvoiceTarget.invoice_number}`}
          initialFocusSelector="#sales-cancel-reason"
          onClose={() => {
            setCancelInvoiceTarget(null);
            setCancelInvoiceReasonError("");
          }}
          panelClassName="contents"
        >
          <form
            onSubmit={submitCancelInvoice}
            noValidate
            className="flex max-h-[calc(100dvh-2rem)] w-full max-w-md flex-col overflow-hidden rounded-xl border border-border bg-white shadow-2xl"
          >
            <div className="min-h-0 overflow-y-auto p-5">
              <h2 className="text-base font-extrabold">إلغاء مسودة الفاتورة {cancelInvoiceTarget.invoice_number}</h2>
              <p className="mt-2 text-xs text-muted">سيتم حفظ سبب الإلغاء في سجل التدقيق.</p>
              <label htmlFor="sales-cancel-reason" className="mt-4 block text-xs font-bold">سبب الإلغاء *</label>
              <textarea
                id="sales-cancel-reason"
                required
                minLength={3}
                rows={4}
                value={cancelInvoiceReason}
                onChange={(event) => {
                  setCancelInvoiceReason(event.target.value);
                  setCancelInvoiceReasonError("");
                }}
                aria-invalid={Boolean(cancelInvoiceReasonError)}
                aria-describedby={cancelInvoiceReasonError
                  ? "sales-cancel-guidance sales-cancel-reason-error"
                  : "sales-cancel-guidance"}
                className="mt-1 w-full rounded-lg border border-border p-3 text-sm"
              />
              <p id="sales-cancel-guidance" className="mt-1 text-[11px] text-muted">أدخل ثلاثة أحرف على الأقل لسبب الإلغاء.</p>
              {cancelInvoiceReasonError && <p id="sales-cancel-reason-error" role="alert" className="mt-2 text-xs font-bold text-rose-800">{cancelInvoiceReasonError}</p>}
              {cancelInvoiceTarget.paid_amount > 0 && (
                <label className="mt-4 flex items-start gap-2 rounded-lg border border-border bg-gray-50 p-3 text-xs font-semibold">
                  <input
                    type="checkbox"
                    checked={cancelInvoiceRefundCash}
                    onChange={(event) => setCancelInvoiceRefundCash(event.target.checked)}
                    className="mt-0.5"
                  />
                  <span>رد المبلغ المدفوع نقداً من الخزينة. اتركه دون تحديد لإضافة المبلغ إلى رصيد العميل.</span>
                </label>
              )}
              {cancelInvoiceActionError && <p role="alert" className="mt-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-bold text-rose-800">{cancelInvoiceActionError}</p>}
            </div>
            <div className="sticky bottom-0 flex justify-end gap-2 border-t border-border bg-white p-4">
              <Button type="button" variant="outline" disabled={cancelInvoiceLoading} onClick={() => setCancelInvoiceTarget(null)}>رجوع</Button>
              <Button type="submit" variant="destructive" disabled={cancelInvoiceLoading}>
                {cancelInvoiceLoading ? "جارٍ الإلغاء..." : "تأكيد الإلغاء"}
              </Button>
            </div>
          </form>
        </PanelDialog>
      )}
      {cancelResTarget && (
        <PanelDialog
          ariaLabel={`إلغاء الحجز ${cancelResTarget.reservation_number}`}
          initialFocusSelector="#reservation-cancel-reason"
          onClose={() => {
            setCancelResTarget(null);
            setCancelResReasonError("");
            setCancelResActionError("");
          }}
          panelClassName="contents"
        >
          <form
            onSubmit={submitCancelReservation}
            noValidate
            className="flex max-h-[calc(100dvh-2rem)] w-full max-w-md flex-col overflow-hidden rounded-xl border border-border bg-white shadow-2xl"
          >
            <div className="min-h-0 overflow-y-auto p-5">
              <h2 className="text-base font-extrabold">إلغاء الحجز {cancelResTarget.reservation_number}</h2>
              <p className="mt-2 text-xs text-muted">سيتم حفظ سبب الإلغاء وتحديث حالة الحجز فوراً.</p>
              <label htmlFor="reservation-cancel-reason" className="mt-4 block text-xs font-bold">سبب الإلغاء *</label>
              <textarea
                id="reservation-cancel-reason"
                required
                minLength={3}
                rows={4}
                value={cancelResReason}
                onChange={(event) => {
                  setCancelResReason(event.target.value);
                  setCancelResReasonError("");
                }}
                aria-invalid={Boolean(cancelResReasonError)}
                className="mt-1 w-full rounded-lg border border-border p-3 text-sm"
              />
              <p className="mt-1 text-[11px] text-muted">أدخل ثلاثة أحرف على الأقل لسبب الإلغاء.</p>
              {cancelResReasonError && <p role="alert" className="mt-2 text-xs font-bold text-rose-800">{cancelResReasonError}</p>}
              {cancelResTarget.paid_amount > 0 && (
                <label className="mt-4 flex items-start gap-2 rounded-lg border border-border bg-gray-50 p-3 text-xs font-semibold">
                  <input
                    type="checkbox"
                    checked={cancelResRefundCash}
                    onChange={(event) => setCancelResRefundCash(event.target.checked)}
                    className="mt-0.5"
                  />
                  <span>رد العربون ({formatCurrency(cancelResTarget.paid_amount)}) نقداً من الخزينة. اتركه دون تحديد لإضافة المبلغ إلى رصيد العميل الدائن.</span>
                </label>
              )}
              {cancelResActionError && <p role="alert" className="mt-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-bold text-rose-800">{cancelResActionError}</p>}
            </div>
            <div className="sticky bottom-0 flex justify-end gap-2 border-t border-border bg-white p-4">
              <Button type="button" variant="outline" disabled={cancelResLoading} onClick={() => setCancelResTarget(null)}>رجوع</Button>
              <Button type="submit" variant="destructive" disabled={cancelResLoading}>
                {cancelResLoading ? "جارٍ الإلغاء..." : "تأكيد إلغاء الحجز"}
              </Button>
            </div>
          </form>
        </PanelDialog>
      )}
      {cancelInvoiceActionError && !cancelInvoiceTarget && (
        <p role="alert" className="fixed top-[86px] left-1/2 z-[60] w-[min(92vw,460px)] -translate-x-1/2 rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-bold text-rose-800 shadow-lg">
          {cancelInvoiceActionError}
          <button type="button" className="mr-3 underline" onClick={() => setCancelInvoiceActionError("")}>إغلاق</button>
        </p>
      )}
    </AppShell>
  );
}
