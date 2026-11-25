"use client";

import React, { useEffect, useState } from "react";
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
import { formatCurrency, formatDate } from "@/lib/utils";
import { approveSalesInvoice, cancelSalesInvoiceAction, cancelReservationAction } from "@/server/actions/sales";
import { createClient } from "@/lib/supabase/client";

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
  reservation_date: string;
  warehouse_name: string;
  total_amount: number;
  paid_amount: number;
  remaining_amount: number;
  status: string;
}

export default function SalesPage() {
  const [activeMainTab, setActiveMainTab] = useState<"INVOICES" | "RESERVATIONS">("INVOICES");
  const [invoices, setInvoices] = useState<InvoiceRow[]>([]);
  const [reservations, setReservations] = useState<ReservationRow[]>([]);
  const [activeFilter, setActiveFilter] = useState<string>("ALL");
  const [searchQuery, setSearchQuery] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const loadData = async () => {
    setLoading(true);
    const supabase = createClient();

    const [{ data: invData }, { data: resData }] = await Promise.all([
      supabase
        .from("sales_invoices")
        .select(
          "id, invoice_number, invoice_date, status, payment_type, subtotal, discount_amount, freight_charge, total_amount, paid_amount, remaining_balance, is_direct_dropship, customer:customers!sales_invoices_customer_id_fkey(name_ar), sub_customer:customers!sales_invoices_sub_customer_id_fkey(name_ar), warehouses(name_ar)"
        )
        .order("created_at", { ascending: false }),
      supabase
        .from("reservations")
        .select("id, reservation_number, qr_token, reservation_date, total_amount, paid_amount, remaining_amount, status, customers!reservations_customer_id_fkey(name_ar), warehouses(name_ar)")
        .order("created_at", { ascending: false }),
    ]);

    setInvoices(
      (invData || []).map((inv: any) => ({
        id: inv.id,
        invoice_number: inv.invoice_number,
        customer_name: inv.customer?.name_ar || "عميل نقدي عام",
        sub_customer_name: inv.sub_customer?.name_ar || undefined,
        invoice_date: inv.invoice_date,
        warehouse_name: inv.warehouses?.name_ar || "-",
        subtotal: Number(inv.subtotal || 0),
        discount_amount: Number(inv.discount_amount || 0),
        freight_charge: Number(inv.freight_charge || 0),
        total_amount: Number(inv.total_amount || 0),
        paid_amount: Number(inv.paid_amount || 0),
        remaining_balance: Number(inv.remaining_balance || 0),
        payment_type: inv.payment_type,
        status: inv.status,
        is_direct_dropship: Boolean(inv.is_direct_dropship),
      }))
    );

    setReservations(
      (resData || []).map((r: any) => ({
        id: r.id,
        reservation_number: r.reservation_number,
        qr_token: r.qr_token,
        customer_name: r.customers?.name_ar || "عميل",
        reservation_date: r.reservation_date,
        warehouse_name: r.warehouses?.name_ar || "-",
        total_amount: Number(r.total_amount || 0),
        paid_amount: Number(r.paid_amount || 0),
        remaining_amount: Number(r.remaining_amount || 0),
        status: r.status,
      }))
    );

    setLoading(false);
  };

  useEffect(() => {
    void loadData();
  }, []);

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

  const handleApproveInvoice = async (inv: InvoiceRow) => {
    if (!confirm(`هل أنت متأكد من اعتماد الفاتورة رقم ${inv.invoice_number} وخصم المخزون؟`)) return;
    setBusyId(inv.id);
    try {
      await approveSalesInvoice(inv.id);
      await loadData();
      alert(`تم اعتماد الفاتورة ${inv.invoice_number} بنجاح!`);
    } catch (e: any) {
      alert(e.message || "فشل اعتماد الفاتورة");
    } finally {
      setBusyId(null);
    }
  };

  const handleCancelInvoice = async (inv: InvoiceRow) => {
    const reason = prompt(`اكتب سبب إلغاء الفاتورة ${inv.invoice_number}:`);
    if (!reason) return;
    const refundCash = inv.paid_amount > 0 ? confirm("هل سيتم رد المبلغ المدفوع كاش من الخزينة؟ (اضغط إلغاء لتركه كرصيد للعميل)") : false;
    setBusyId(inv.id);
    try {
      await cancelSalesInvoiceAction({ invoiceId: inv.id, reason, refundCash });
      await loadData();
    } catch (e: any) {
      alert(e.message);
    } finally {
      setBusyId(null);
    }
  };

  const handleCancelReservation = async (r: ReservationRow) => {
    const reason = prompt(`اكتب سبب إلغاء الحجز ${r.reservation_number}:`);
    if (!reason) return;
    setBusyId(r.id);
    try {
      await cancelReservationAction({ reservationId: r.id, reason, refundMode: "NONE" });
      await loadData();
    } catch (e: any) {
      alert(e.message);
    } finally {
      setBusyId(null);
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
          <StatCard title="إجمالي المبيعات المعتمدة" value={formatCurrency(totalSalesApproved)} icon={<Receipt className="w-5 h-5 text-brand" />} />
          <StatCard title="أرصدة آجلة مستحقة" value={formatCurrency(totalReceivables)} icon={<Clock className="w-5 h-5 text-status-amber" />} />
          <StatCard title="حجوزات العملاء النشطة" value={reservations.filter((r) => ["RESERVED", "PARTIAL_DELIVERY"].includes(r.status)).length} icon={<BookmarkCheck className="w-5 h-5 text-blue-600" />} />
          <StatCard title="فواتير مسودة بانتظار الاعتماد" value={invoices.filter((i) => i.status === "DRAFT").length} icon={<ShieldCheck className="w-5 h-5 text-status-green" />} />
        </div>

        {/* Main Tabs */}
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

          <div className="flex items-center gap-2 flex-1 max-w-md">
            <div className="relative flex-1">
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

        {activeMainTab === "INVOICES" ? (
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

            <div className="bg-surface border border-border rounded-card overflow-x-auto shadow-card">
              <table className="w-full text-right text-xs">
                <thead className="bg-[#f8fafc] border-b border-border text-muted">
                  <tr>
                    <th className="p-3.5 font-extrabold">رقم الفاتورة</th>
                    <th className="p-3.5 font-extrabold">العميل</th>
                    <th className="p-3.5 font-extrabold">المخزن</th>
                    <th className="p-3.5 font-extrabold">التاريخ</th>
                    <th className="p-3.5 font-extrabold">الإجمالي</th>
                    <th className="p-3.5 font-extrabold">المدفوع / المتبقي</th>
                    <th className="p-3.5 font-extrabold">الحالة</th>
                    <th className="p-3.5 font-extrabold text-center">إجراءات</th>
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
                            <span className="block text-[10px] text-muted">المستلم الفرعي: {inv.sub_customer_name}</span>
                          )}
                        </td>
                        <td className="p-3.5 text-muted">{inv.warehouse_name}</td>
                        <td className="p-3.5 text-muted">{formatDate(inv.invoice_date)}</td>
                        <td className="p-3.5 font-extrabold">{formatCurrency(inv.total_amount)}</td>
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
                            {inv.status === "APPROVED" ? "معتمدة" : inv.status === "DRAFT" ? "مسودة" : inv.status === "CANCELLED" ? "ملغاة" : inv.status}
                          </StatusBadge>
                        </td>
                        <td className="p-3.5">
                          <div className="flex items-center justify-center gap-1.5">
                            <Link href={`/sales/${inv.id}`}>
                              <Button variant="outline" size="sm" title="عرض وطباعة">
                                <Eye className="w-3.5 h-3.5" />
                              </Button>
                            </Link>
                            {inv.status !== "CANCELLED" && (
                              <Link href={`/sales/${inv.id}/edit`}>
                                <Button variant="soft" size="sm" title="تعديل الفاتورة">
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
                            {inv.status !== "CANCELLED" && (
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
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        ) : (
          /* RESERVATIONS TABLE */
          <div className="bg-surface border border-border rounded-card overflow-x-auto shadow-card">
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
                      <td className="p-3.5 font-bold">{res.customer_name}</td>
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
        )}
      </div>
    </AppShell>
  );
}
