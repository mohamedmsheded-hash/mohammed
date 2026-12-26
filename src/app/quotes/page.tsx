"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  FileSpreadsheet,
  PlusCircle,
  Search,
  Filter,
  Clock,
  CheckCircle2,
  AlertTriangle,
  ArrowRight,
  Boxes,
  Lock,
  Calendar,
  X,
  FileCheck,
  Receipt,
} from "lucide-react";
import { AppShell } from "@/components/layout/app-shell";
import { StatCard } from "@/components/ui/stat-card";
import { Button } from "@/components/ui/button";
import { NumericInput } from "@/components/ui/numeric-input";
import { StatusBadge } from "@/components/ui/status-badge";
import { formatCurrency, formatDate, roundMoney } from "@/lib/utils";
import { isProductionRuntime, isTestEntityName, isTestProductRecord } from "@/lib/product-guards";
import { createClient } from "@/lib/supabase/client";
import { convertQuotationToInvoiceAction, createQuotationAction } from "@/server/actions/reports";
import { createReservationAction } from "@/server/actions/sales";

interface QuoteRow {
  id: string;
  quote_number: string;
  customer_name: string;
  quote_date: string;
  expiry_date: string;
  items_summary: string;
  total_amount: number;
  is_stock_reserved: boolean;
  status: "ACTIVE" | "EXPIRED" | "CONVERTED" | "REJECTED";
  created_by_name: string;
  converted_invoice_number?: string;
  warehouse_id?: string | null;
  notes?: string;
}

interface CustomerOption { id: string; name_ar: string; customer_tier?: string | null }
interface ProductOption { id: string; name_ar: string; base_unit_id: string; current_sale_price: number; wholesale_price: number; vip_price: number }
interface WarehouseOption { id: string; name_ar: string }

function resolveTierPrice(product: ProductOption, tier?: string | null): number {
  if (tier === "VIP" && product.vip_price > 0) return roundMoney(product.vip_price);
  if (tier === "WHOLESALE" && product.wholesale_price > 0) return roundMoney(product.wholesale_price);
  return roundMoney(product.current_sale_price);
}

export default function QuotesPage() {
  const router = useRouter();
  const [quotes, setQuotes] = useState<QuoteRow[]>([]);
  const [reservations, setReservations] = useState<QuoteRow[]>([]);
  const [customers, setCustomers] = useState<CustomerOption[]>([]);
  const [products, setProducts] = useState<ProductOption[]>([]);
  const [warehouses, setWarehouses] = useState<WarehouseOption[]>([]);
  const [searchTerm, setSearchTerm] = useState("");
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(true);
  const [convertTarget, setConvertTarget] = useState<QuoteRow | null>(null);
  const [convertWarehouseId, setConvertWarehouseId] = useState("");
  const [converting, setConverting] = useState(false);
  const [convertError, setConvertError] = useState("");

  // Form state
  const [formData, setFormData] = useState({
    customer_id: "",
    customer_name: "",
    product_id: "",
    product_name: "",
    warehouse_id: "",
    base_unit_id: "",
    expiry_hours: "48",
    quantity: 0,
    unit_price: 0,
    is_stock_reserved: false,
    notes: "",
  });

  const loadQuotesData = async () => {
    setLoading(true);
    const supabase = createClient();
    const [quotesResult, reservationsResult, customersResult, productsResult, warehousesResult] = await Promise.all([
      supabase.from("quotations").select("id,quote_number,customer_name_snap,quote_date,expiry_date,items_summary,total_amount,status,converted_doc_number,lines_json,notes").order("created_at", { ascending: false }),
      supabase.from("reservations").select("id,reservation_number,customer:customers(name_ar),reservation_date,expiry_date,status,total_amount,notes").order("created_at", { ascending: false }).limit(100),
      supabase.from("customers").select("id,name_ar,customer_tier").is("parent_customer_id", null).eq("is_active", true).order("name_ar"),
      supabase.from("products").select("id,name_ar,base_unit_id,current_sale_price,wholesale_price,vip_price").eq("is_active", true).order("name_ar"),
      supabase.from("warehouses").select("id,name_ar").eq("is_active", true).order("name_ar"),
    ]);

    const quoteRows: QuoteRow[] = (quotesResult.data || []).map((q: any) => {
      const firstLine = Array.isArray(q.lines_json) ? q.lines_json[0] : null;
      return {
        id: q.id,
        quote_number: q.quote_number,
        customer_name: q.customer_name_snap,
        quote_date: q.quote_date,
        expiry_date: q.expiry_date,
        items_summary: q.items_summary || "-",
        total_amount: Number(q.total_amount || 0),
        is_stock_reserved: Boolean(firstLine?.is_stock_reserved),
        status: q.status === "CONVERTED_INVOICE" || q.status === "CONVERTED_RESERVATION" ? "CONVERTED" : q.status,
        created_by_name: "",
        converted_invoice_number: q.converted_doc_number || undefined,
        warehouse_id: firstLine?.warehouse_id || null,
        notes: q.notes || undefined,
      };
    });
    const reservationRows: QuoteRow[] = (reservationsResult.data || []).map((r: any) => ({
      id: r.id,
      quote_number: r.reservation_number,
      customer_name: r.customer?.name_ar || "عميل",
      quote_date: r.reservation_date,
      expiry_date: r.expiry_date || r.reservation_date,
      items_summary: "حجز مخزني",
      total_amount: Number(r.total_amount || 0),
      is_stock_reserved: true,
      status: r.status === "CANCELLED" ? "REJECTED" : r.status === "COMPLETED" ? "CONVERTED" : "ACTIVE",
      created_by_name: "",
      notes: r.notes || undefined,
    }));
    const hideTest = isProductionRuntime();
    setReservations(reservationRows);
    setQuotes([...quoteRows, ...reservationRows]);
    setCustomers((customersResult.data || []).filter((c: any) => !hideTest || !isTestEntityName(c.name_ar)));
    setProducts((productsResult.data || [])
      .filter((p: any) => !hideTest || !isTestProductRecord({ name_ar: p.name_ar }))
      .map((p: any) => ({
        ...p,
        current_sale_price: Number(p.current_sale_price || 0),
        wholesale_price: Number(p.wholesale_price || p.current_sale_price || 0),
        vip_price: Number(p.vip_price || p.current_sale_price || 0),
      })));
    setWarehouses(warehousesResult.data || []);
    setLoading(false);
  };

  useEffect(() => {
    void loadQuotesData();
  }, []);

  const filteredQuotes = quotes.filter((q) => {
    const matchesSearch =
      q.quote_number.toLowerCase().includes(searchTerm.toLowerCase()) ||
      q.customer_name.includes(searchTerm) ||
      (q.notes && q.notes.includes(searchTerm));
    const matchesStatus = statusFilter === "ALL" || q.status === statusFilter;
    return matchesSearch && matchesStatus;
  });

  const pureQuotes = quotes.filter((q) => !q.is_stock_reserved);
  const activeCount = pureQuotes.filter((q) => q.status === "ACTIVE").length;
  const activeValue = pureQuotes
    .filter((q) => q.status === "ACTIVE")
    .reduce((sum, q) => sum + q.total_amount, 0);
  const reservedStockCount = reservations.filter((q) => q.status === "ACTIVE").length;
  const convertedCount = pureQuotes.filter((q) => q.status === "CONVERTED").length;
  const conversionRate = pureQuotes.length > 0 ? (convertedCount / pureQuotes.length) * 100 : null;

  const handleConvertToInvoice = (quote: QuoteRow) => {
    if (quote.is_stock_reserved) {
      alert("الحجوزات تُحول من شاشة تفاصيل الحجز للحفاظ على السعر المحجوز.");
      router.push(`/reservations/${quote.id}`);
      return;
    }

    const existingValidWh =
      quote.warehouse_id && warehouses.some((w) => w.id === quote.warehouse_id)
        ? quote.warehouse_id
        : "";
    setConvertTarget(quote);
    setConvertWarehouseId(existingValidWh);
    setConvertError("");
  };

  const handleConfirmConvertToInvoice = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!convertTarget) return;
    if (!convertWarehouseId) {
      setConvertError("يرجى اختيار المخزن الذي ستصدر منه الفاتورة.");
      return;
    }

    setConverting(true);
    setConvertError("");
    try {
      const result = await convertQuotationToInvoiceAction(convertTarget.id, convertWarehouseId);
      setConvertTarget(null);
      router.push(`/sales/${result.invoiceId}`);
    } catch (error) {
      setConvertError(error instanceof Error ? error.message : "تعذر تحويل عرض السعر إلى فاتورة.");
    } finally {
      setConverting(false);
    }
  };

  const handleCreateQuote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formData.customer_id || !formData.product_id || formData.quantity <= 0 || formData.unit_price < 0) {
      alert("يرجى اختيار العميل والصنف وإدخال الكمية والسعر بشكل صحيح.");
      return;
    }

    setSaving(true);
    try {
      const today = new Date();
      const expiry = new Date(today);
      expiry.setHours(expiry.getHours() + Number(formData.expiry_hours));
      const toIsoDate = (value: Date) => value.toISOString().split("T")[0];
      const line = {
        product_id: formData.product_id,
        product_name: formData.product_name,
        entered_quantity: formData.quantity,
        entered_unit_id: formData.base_unit_id,
        conversion_factor: 1,
        base_quantity: formData.quantity,
        unit_price: formData.unit_price,
        line_discount: 0,
        is_scrap: false,
        warehouse_id: formData.warehouse_id || null,
        is_stock_reserved: formData.is_stock_reserved,
      };

      if (formData.is_stock_reserved && !formData.warehouse_id) {
        throw new Error("يلزم اختيار مخزن للحجز.");
      }

      await createQuotationAction({
        customer_id: formData.customer_id,
        customer_name_snap: formData.customer_name,
        quote_date: toIsoDate(today),
        expiry_date: toIsoDate(expiry),
        items_summary: `${formData.product_name} × ${formData.quantity}`,
        total_amount: formData.quantity * formData.unit_price,
        lines_json: [line],
        notes: formData.notes,
      });

      if (formData.is_stock_reserved && formData.warehouse_id) {
        await createReservationAction({
          warehouse_id: formData.warehouse_id,
          customer_id: formData.customer_id,
          reservation_date: toIsoDate(today),
          expiry_date: toIsoDate(expiry),
          notes: formData.notes,
          lines: [{
            product_id: formData.product_id,
            entered_quantity: formData.quantity,
            entered_unit_id: formData.base_unit_id,
            conversion_factor: 1,
            base_quantity: formData.quantity,
            unit_price: formData.unit_price,
            line_discount: 0,
            is_scrap: false,
          }],
        });
      }

      setIsModalOpen(false);
      await loadQuotesData();
    } catch (error) {
      alert(error instanceof Error ? error.message : "فشل حفظ عرض السعر.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <AppShell
      breadcrumbs={[
        { label: "الرئيسية", href: "/" },
        { label: "عروض الأسعار والحجوزات" },
      ]}
    >
      <div className="space-y-6">
        {/* Header */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold text-gray-900 flex items-center gap-2">
              <FileSpreadsheet className="w-7 h-7 text-primary" />
              عروض الأسعار وحجوزات بضاعة مواد البناء
            </h1>
            <p className="text-sm text-gray-500 mt-1">
              إصدار عروض أسعار محددة الصلاحية زمنياً (48 ساعة للحديد/الأسمنت) مع حجز الكميات وتحويل مباشر لفواتير بيع
            </p>
          </div>

          <Button
            onClick={() => setIsModalOpen(true)}
            className="flex items-center gap-2 bg-primary hover:bg-primary-hover text-white shadow-sm"
          >
            <PlusCircle className="w-5 h-5" />
            <span>عرض سعر / حجز جديد</span>
          </Button>
        </div>

        {/* KPIs */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <StatCard
            title="عروض أسعار سارية"
            value={activeCount}
            subtitle="قيد تفاوض العملاء"
            icon={Clock}
            color="primary"
          />
          <StatCard
            title="إجمالي قيمة العروض النشطة"
            value={formatCurrency(activeValue)}
            subtitle="فرص بيع مرتقبة"
            icon={FileSpreadsheet}
            color="neutral"
          />
          <StatCard
            title="حجوزات مخزون مؤكدة"
            value={reservedStockCount}
            subtitle="كميات محجوزة مؤقتاً"
            icon={Boxes}
            color="warning"
          />
          <StatCard
            title="نسبة التحويل لفواتير"
            value={conversionRate === null ? "—" : `${conversionRate.toFixed(1)}%`}
            subtitle={conversionRate === null ? "لا توجد عروض بعد" : "معدل قبول العروض"}
            icon={CheckCircle2}
            color="success"
          />
        </div>

        {/* Search & Filter */}
        <div className="bg-white p-4 rounded-xl border border-gray-200 shadow-xs flex flex-col md:flex-row items-center justify-between gap-4">
          <div className="relative flex-1 w-full">
            <Search className="w-4 h-4 text-gray-400 absolute right-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              placeholder="بحث برقم العرض، اسم العميل، أو تفاصيل الملاحظات..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="w-full pr-9 pl-4 py-2 border border-gray-300 rounded-lg text-sm focus:outline-hidden focus:border-primary focus:ring-1 focus:ring-primary"
            />
          </div>

          <div className="flex items-center gap-2 w-full md:w-auto">
            <Filter className="w-4 h-4 text-gray-400" />
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-hidden focus:border-primary bg-white min-w-[170px]"
            >
              <option value="ALL">جميع الحالات</option>
              <option value="ACTIVE">سارٍ وفعال</option>
              <option value="CONVERTED">تم تحويله لفاتورة</option>
              <option value="EXPIRED">منتهي الصلاحية</option>
              <option value="REJECTED">مرفوض</option>
            </select>
          </div>
        </div>

        {/* Quotes Table / Mobile Cards */}
        <div className="bg-white rounded-xl border border-gray-200 shadow-xs overflow-hidden">
          <div className="divide-y divide-gray-100 md:hidden">
            {loading && <p className="py-8 text-center text-xs text-gray-500">جاري تحميل عروض الأسعار والحجوزات...</p>}
            {!loading && filteredQuotes.length === 0 && <p className="py-8 text-center text-xs text-gray-500">لا توجد عروض أو حجوزات مسجلة</p>}
            {!loading && filteredQuotes.map((quote) => (
              <article key={quote.id} className="p-4 space-y-2.5 text-xs">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-mono font-bold text-gray-900 text-sm">{quote.quote_number}</div>
                    <div className="text-[11px] text-gray-400">{quote.quote_date} · ينتهي: {quote.expiry_date}</div>
                  </div>
                  <div className="shrink-0">
                    {quote.status === "ACTIVE" && (
                      <span className="inline-block text-[10px] font-bold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-full border border-emerald-200">سارٍ وفعال</span>
                    )}
                    {quote.status === "CONVERTED" && (
                      <span className="inline-block text-[10px] font-bold text-blue-700 bg-blue-50 px-2 py-0.5 rounded-full border border-blue-200">تم التحويل</span>
                    )}
                    {quote.status === "EXPIRED" && (
                      <span className="inline-block text-[10px] font-medium text-rose-700 bg-rose-50 px-2 py-0.5 rounded-full border border-rose-200">منتهي</span>
                    )}
                    {quote.status === "REJECTED" && (
                      <span className="inline-block text-[10px] font-medium text-rose-700 bg-rose-50 px-2 py-0.5 rounded-full border border-rose-200">ملغي / مرفوض</span>
                    )}
                  </div>
                </div>
                <div className="font-bold text-gray-900">{quote.customer_name}</div>
                <div className="text-gray-700">{quote.items_summary}</div>
                <div className="flex items-center justify-between gap-2 pt-1">
                  <div>
                    <span className="font-mono font-bold text-gray-900 text-sm">{formatCurrency(quote.total_amount)}</span>
                    {quote.is_stock_reserved && (
                      <span className="mr-2 inline-flex items-center gap-1 text-[10px] font-semibold text-amber-700 bg-amber-50 px-2 py-0.5 rounded-full border border-amber-200">
                        <Lock className="w-2.5 h-2.5" /> محجوز
                      </span>
                    )}
                  </div>
                  {quote.status === "ACTIVE" && (
                    <Button
                      size="sm"
                      onClick={() => handleConvertToInvoice(quote)}
                      className="bg-primary hover:bg-primary-hover text-white text-xs px-3 py-1.5 flex items-center gap-1"
                    >
                      <Receipt className="w-3.5 h-3.5" />
                      <span>تحويل لفاتورة</span>
                    </Button>
                  )}
                </div>
              </article>
            ))}
          </div>
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-right text-xs">
              <thead className="bg-gray-50 border-b border-gray-200 text-gray-600 font-semibold">
                <tr>
                  <th className="py-3 px-4">رقم العرض والتاريخ</th>
                  <th className="py-3 px-4">العميل</th>
                  <th className="py-3 px-4">الأصناف والكميات</th>
                  <th className="py-3 px-4">تاريخ انتهاء السريان</th>
                  <th className="py-3 px-4">إجمالي القيمة التقديرية</th>
                  <th className="py-3 px-4">حجز المخزون</th>
                  <th className="py-3 px-4">الحالة</th>
                  <th className="py-3 px-4">إجراءات</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {loading && <tr><td colSpan={8} className="py-8 text-center text-gray-500">جاري تحميل عروض الأسعار والحجوزات...</td></tr>}
                {!loading && filteredQuotes.length === 0 && <tr><td colSpan={8} className="py-8 text-center text-gray-500">لا توجد عروض أو حجوزات مسجلة</td></tr>}
                {filteredQuotes.map((quote) => (
                  <tr key={quote.id} className="hover:bg-gray-50/70 transition-colors">
                    <td className="py-3.5 px-4 font-mono">
                      <div className="font-bold text-gray-900 text-sm">{quote.quote_number}</div>
                      <div className="text-gray-400 text-[11px]">{quote.quote_date}</div>
                    </td>
                    <td className="py-3.5 px-4">
                      <div className="font-bold text-gray-900">{quote.customer_name}</div>
                      {quote.notes && (
                        <div className="text-gray-500 text-[11px] italic mt-0.5 line-clamp-1">
                          &quot;{quote.notes}&quot;
                        </div>
                      )}
                    </td>
                    <td className="py-3.5 px-4 text-gray-800 font-medium max-w-xs">
                      {quote.items_summary}
                    </td>
                    <td className="py-3.5 px-4 font-mono">
                      <div className="flex items-center gap-1 font-bold text-gray-800">
                        <Calendar className="w-3.5 h-3.5 text-gray-400" />
                        {quote.expiry_date}
                      </div>
                    </td>
                    <td className="py-3.5 px-4 font-mono font-bold text-gray-900 text-sm">
                      {formatCurrency(quote.total_amount)}
                    </td>
                    <td className="py-3.5 px-4">
                      {quote.is_stock_reserved ? (
                        <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-700 bg-amber-50 px-2 py-0.5 rounded-full border border-amber-200">
                          <Lock className="w-3 h-3" />
                          محجوز بالمخزن
                        </span>
                      ) : (
                        <span className="text-gray-400 text-[11px]">غير محجوز</span>
                      )}
                    </td>
                    <td className="py-3.5 px-4">
                      {quote.status === "ACTIVE" && (
                        <span className="inline-block text-[11px] font-bold text-emerald-700 bg-emerald-50 px-2.5 py-1 rounded-full border border-emerald-200">
                          سارٍ وفعال
                        </span>
                      )}
                      {quote.status === "CONVERTED" && (
                        <div className="space-y-0.5">
                          <span className="inline-block text-[11px] font-bold text-blue-700 bg-blue-50 px-2.5 py-0.5 rounded-full border border-blue-200">
                            تم التحويل لفاتورة
                          </span>
                          <div className="text-[10px] text-gray-500 font-mono">
                            {quote.converted_invoice_number}
                          </div>
                        </div>
                      )}
                      {quote.status === "EXPIRED" && (
                        <span className="inline-block text-[11px] font-medium text-rose-700 bg-rose-50 px-2 py-0.5 rounded-full border border-rose-200">
                          منتهي الصلاحية
                        </span>
                      )}
                    </td>
                    <td className="py-3.5 px-4">
                      {quote.status === "ACTIVE" ? (
                        <Button
                          size="sm"
                          onClick={() => handleConvertToInvoice(quote)}
                          className="bg-primary hover:bg-primary-hover text-white text-xs px-2.5 py-1 flex items-center gap-1 shadow-xs"
                        >
                          <Receipt className="w-3.5 h-3.5" />
                          <span>تحويل لفاتورة</span>
                        </Button>
                      ) : (
                        <span className="text-gray-400 text-[11px]">-</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* New Quote Modal */}
      {isModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-xs p-4">
          <div className="bg-white rounded-2xl border border-gray-200 shadow-2xl w-full max-w-lg overflow-hidden animate-in fade-in zoom-in-95">
            <div className="flex items-center justify-between p-5 border-b border-gray-100 bg-gray-50/50">
              <div className="flex items-center gap-2">
                <FileSpreadsheet className="w-5 h-5 text-primary" />
                <h3 className="font-bold text-gray-900 text-lg">تحرير عرض سعر وحجز بضاعة جديد</h3>
              </div>
              <button
                onClick={() => setIsModalOpen(false)}
                className="text-gray-400 hover:text-gray-600 p-1 rounded-lg"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleCreateQuote} className="p-6 space-y-4">
              <div>
                <label className="block text-xs font-semibold text-gray-700 mb-1">
                  العميل *
                </label>
                <select
                  value={formData.customer_id}
                  onChange={(e) => {
                    const customer = customers.find((item) => item.id === e.target.value);
                    const product = products.find((item) => item.id === formData.product_id);
                    setFormData({
                      ...formData,
                      customer_id: e.target.value,
                      customer_name: customer?.name_ar || "",
                      unit_price: product ? resolveTierPrice(product, customer?.customer_tier) : formData.unit_price,
                    });
                  }}
                  className="w-full border border-gray-300 rounded-lg p-2.5 text-sm focus:outline-hidden focus:border-primary bg-white"
                  required
                >
                  <option value="">اختر عميلًا</option>
                  {customers.map((customer) => (
                    <option key={customer.id} value={customer.id}>
                      {customer.name_ar}
                      {customer.customer_tier === "VIP" ? " (VIP)" : customer.customer_tier === "WHOLESALE" ? " (جملة)" : ""}
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-gray-700 mb-1">
                    مدة سريان العرض *
                  </label>
                  <select
                    value={formData.expiry_hours}
                    onChange={(e) => setFormData({ ...formData, expiry_hours: e.target.value })}
                    className="w-full border border-gray-300 rounded-lg p-2.5 text-sm focus:outline-hidden focus:border-primary bg-white font-semibold"
                  >
                    <option value="24">24 ساعة (عاجل - حديد/أسمنت)</option>
                    <option value="48">48 ساعة (افتراضي سوق مواد البناء)</option>
                    <option value="72">72 ساعة (3 أيام)</option>
                    <option value="168">أسبوع كامل (رمل وطوب)</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-gray-700 mb-1">
                    الصنف المطلوب *
                  </label>
                  <select
                    value={formData.product_id}
                    onChange={(e) => {
                      const product = products.find((item) => item.id === e.target.value);
                      const customer = customers.find((item) => item.id === formData.customer_id);
                      setFormData({
                        ...formData,
                        product_id: e.target.value,
                        product_name: product?.name_ar || "",
                        base_unit_id: product?.base_unit_id || "",
                        unit_price: product ? resolveTierPrice(product, customer?.customer_tier) : 0,
                      });
                    }}
                    className="w-full border border-gray-300 rounded-lg p-2.5 text-sm focus:outline-hidden focus:border-primary bg-white"
                    required
                  >
                    <option value="">اختر الصنف</option>
                    {products.map((product) => <option key={product.id} value={product.id}>{product.name_ar}</option>)}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-gray-700 mb-1">
                    الكمية المطلوبة *
                  </label>
                  <NumericInput
                    step="0.1"
                    min="1"
                    value={formData.quantity}
                    onChange={(e) => setFormData({ ...formData, quantity: Number(e.target.value) })}
                    className="w-full border border-gray-300 rounded-lg p-2.5 text-sm focus:outline-hidden focus:border-primary font-mono"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-gray-700 mb-1">
                    سعر الوحدة المعروض (ج.م) *
                  </label>
                  <NumericInput
                    step="0.01"
                    value={roundMoney(formData.unit_price)}
                    onChange={(e) => setFormData({ ...formData, unit_price: roundMoney(e.target.value) })}
                    className="w-full border border-gray-300 rounded-lg p-2.5 text-sm focus:outline-hidden focus:border-primary font-mono"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-gray-700 mb-1">
                  {formData.is_stock_reserved ? "المخزن للحجز *" : "المخزن (مقترح عند التحويل لفاتورة)"}
                </label>
                <select
                  value={formData.warehouse_id}
                  onChange={(e) => setFormData({ ...formData, warehouse_id: e.target.value })}
                  className="w-full border border-gray-300 rounded-lg p-2.5 text-sm focus:outline-hidden focus:border-primary bg-white"
                  required={formData.is_stock_reserved}
                >
                  <option value="">{formData.is_stock_reserved ? "اختر المخزن" : "سيُحدد عند التحويل لفاتورة"}</option>
                  {warehouses.map((warehouse) => <option key={warehouse.id} value={warehouse.id}>{warehouse.name_ar}</option>)}
                </select>
              </div>

              {/* Stock Reservation Option */}
              <div className="p-3.5 rounded-xl border border-blue-200 bg-blue-50/60 space-y-1">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={formData.is_stock_reserved}
                    onChange={(e) => setFormData({ ...formData, is_stock_reserved: e.target.checked })}
                    className="w-4 h-4 text-primary rounded-sm border-gray-300 focus:ring-primary"
                  />
                  <span className="text-xs font-bold text-gray-900">
                    حجز الكمية بالمخزن (تخصيص رصيد محجوز لحين التحويل)
                  </span>
                </label>
              </div>

              <div>
                <label className="block text-xs font-semibold text-gray-700 mb-1">
                  شروط العرض والملاحظات
                </label>
                <textarea
                  rows={2}
                  value={formData.notes}
                  onChange={(e) => setFormData({ ...formData, notes: e.target.value })}
                  className="w-full border border-gray-300 rounded-lg p-2.5 text-sm focus:outline-hidden focus:border-primary"
                />
              </div>

              {/* Total Preview */}
              <div className="bg-gray-50 p-3 rounded-lg border border-gray-200 flex items-center justify-between text-xs">
                <span className="font-semibold text-gray-600">إجمالي قيمة عرض السعر:</span>
                <span className="font-mono font-bold text-primary text-base">
                  {formatCurrency(formData.quantity * formData.unit_price)}
                </span>
              </div>

              <div className="flex items-center justify-end gap-3 pt-3 border-t border-gray-100">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setIsModalOpen(false)}
                >
                  إلغاء
                </Button>
                <Button type="submit" disabled={saving} className="bg-primary hover:bg-primary-hover text-white">
                  {saving ? "جاري الحفظ..." : "حفظ وإصدار عرض السعر"}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Convert Quotation to Invoice Modal */}
      {convertTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-xs p-4">
          <div role="dialog" aria-modal="true" aria-labelledby="convert-quote-title" className="bg-white rounded-2xl border border-gray-200 shadow-2xl w-full max-w-md overflow-hidden animate-in fade-in zoom-in-95">
            <div className="flex items-center justify-between p-5 border-b border-gray-100 bg-gray-50/50">
              <div className="flex items-center gap-2">
                <Receipt className="w-5 h-5 text-primary" />
                <h3 id="convert-quote-title" className="font-bold text-gray-900 text-base">تحويل عرض السعر إلى فاتورة مسودة</h3>
              </div>
              <button
                type="button"
                aria-label="إغلاق"
                disabled={converting}
                onClick={() => setConvertTarget(null)}
                className="text-gray-400 hover:text-gray-600 p-1 rounded-lg"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleConfirmConvertToInvoice} className="p-6 space-y-4 text-xs">
              <div className="rounded-xl bg-gray-50 border border-gray-200 p-3 space-y-1">
                <div className="flex justify-between gap-2">
                  <span className="text-gray-500">رقم العرض:</span>
                  <strong className="font-mono text-gray-900">{convertTarget.quote_number}</strong>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-gray-500">العميل:</span>
                  <strong className="text-gray-900">{convertTarget.customer_name}</strong>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-gray-500">الأصناف:</span>
                  <span className="text-gray-800 text-left">{convertTarget.items_summary}</span>
                </div>
                <div className="flex justify-between gap-2 pt-1 border-t border-gray-200">
                  <span className="text-gray-500">القيمة التقديرية:</span>
                  <strong className="font-mono text-primary">{formatCurrency(convertTarget.total_amount)}</strong>
                </div>
              </div>

              <div>
                <label htmlFor="convert-quote-warehouse" className="block font-bold text-gray-800 mb-1.5">
                  اختر المخزن الذي ستصدر منه الفاتورة *
                </label>
                <select
                  id="convert-quote-warehouse"
                  required
                  value={convertWarehouseId}
                  onChange={(e) => {
                    setConvertWarehouseId(e.target.value);
                    setConvertError("");
                  }}
                  className="w-full border border-gray-300 rounded-lg p-2.5 text-sm bg-white focus:outline-hidden focus:border-primary"
                >
                  <option value="">اختر المخزن...</option>
                  {warehouses.map((warehouse) => (
                    <option key={warehouse.id} value={warehouse.id}>
                      {warehouse.name_ar}
                    </option>
                  ))}
                </select>
                {!convertTarget.warehouse_id && (
                  <p className="mt-1.5 text-[11px] text-amber-800">
                    عرض السعر لا يحدد مخزناً مسبقاً؛ يرجى اختيار المخزن يدوياً قبل إنشاء المسودة.
                  </p>
                )}
              </div>

              {convertError && (
                <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 font-bold text-rose-800">
                  {convertError}
                </p>
              )}

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-gray-100">
                <Button type="button" variant="outline" disabled={converting} onClick={() => setConvertTarget(null)}>
                  إلغاء
                </Button>
                <Button type="submit" disabled={converting || !convertWarehouseId} className="bg-primary hover:bg-primary-hover text-white">
                  {converting ? "جارٍ إنشاء المسودة وفتحها..." : "إنشاء المسودة وفتحها للمراجعة"}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}
    </AppShell>
  );
}
