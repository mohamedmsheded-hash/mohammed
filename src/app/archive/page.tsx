"use client";

import React, { useEffect, useState } from "react";
import {
  Archive,
  Search,
  Filter,
  FileText,
  Calendar,
  Lock,
  Download,
  Eye,
  CheckCircle2,
  Clock,
  Truck,
  ShieldCheck,
  Hash,
  Paperclip,
  Printer,
  X,
  ExternalLink,
} from "lucide-react";
import { AppShell } from "@/components/layout/app-shell";
import { StatCard } from "@/components/ui/stat-card";
import { Button } from "@/components/ui/button";
import { formatCurrency, formatDate } from "@/lib/utils";
import { createClient } from "@/lib/supabase/client";

interface ArchivedDocument {
  id: string;
  doc_number: string;
  doc_type: "SALES_INVOICE" | "PURCHASE_RECEIPT" | "DELIVERY_POD" | "SALES_RETURN";
  fiscal_year: number;
  doc_date: string;
  party_name: string; // Customer or Supplier
  total_amount: number;
  cogs_locked: number;
  status: string;
  sha256_hash: string;
  attachments_count: number;
  timeline: Array<{
    title: string;
    timestamp: string;
    user: string;
    description: string;
  }>;
  lines: Array<{
    product_name: string;
    quantity: number;
    unit: string;
    unit_price: number;
    unit_cost: number;
    total: number;
  }>;
}

export default function ArchivePage() {
  const [searchTerm, setSearchTerm] = useState("");
  const [fromDate, setFromDate] = useState(() => {
    const date = new Date();
    date.setMonth(date.getMonth() - 1);
    return date.toISOString().slice(0, 10);
  });
  const [toDate, setToDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [typeFilter, setTypeFilter] = useState("ALL");
  const [selectedDoc, setSelectedDoc] = useState<ArchivedDocument | null>(null);
  const [archivedRecords, setArchivedRecords] = useState<ArchivedDocument[]>([]);
  const [counts, setCounts] = useState({ invoices: 0, receipts: 0, deliveries: 0, returns: 0 });
  const [limitScale, setLimitScale] = useState(1);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState("");

  useEffect(() => {
    void (async () => {
      setLoading(true);
      setLoadError("");
      const supabase = createClient();
      try {
        const invLimit = 200 * limitScale;
        const otherLimit = 100 * limitScale;
        const [invoices, receipts, deliveries, returns] = await Promise.all([
          supabase.from("sales_invoices").select("id,invoice_number,invoice_date,status,total_amount,paid_amount,customer_name_snap", { count: "exact" }).gte("invoice_date", fromDate).lte("invoice_date", toDate).order("invoice_date", { ascending: false }).limit(invLimit),
          supabase.from("goods_receipts").select("id,receipt_number,receipt_date,notes", { count: "exact" }).gte("receipt_date", fromDate).lte("receipt_date", toDate).order("receipt_date", { ascending: false }).limit(otherLimit),
          supabase.from("delivery_orders").select("id,delivery_number,created_at,delivered_at,status,proof_of_delivery_url", { count: "exact" }).gte("created_at", `${fromDate}T00:00:00.000Z`).lte("created_at", `${toDate}T23:59:59.999Z`).order("created_at", { ascending: false }).limit(otherLimit),
          supabase.from("sales_returns").select("id,return_number,return_date,total_refund_amount,reason", { count: "exact" }).gte("return_date", fromDate).lte("return_date", toDate).order("return_date", { ascending: false }).limit(otherLimit),
        ]);

        setCounts({
          invoices: invoices.count ?? (invoices.data || []).length,
          receipts: receipts.count ?? (receipts.data || []).length,
          deliveries: deliveries.count ?? (deliveries.data || []).length,
          returns: returns.count ?? (returns.data || []).length,
        });

        const docs: ArchivedDocument[] = [
          ...(invoices.data || []).map((row: any) => ({ id: row.id, doc_number: row.invoice_number, doc_type: "SALES_INVOICE" as const, fiscal_year: Number(row.invoice_date?.slice(0, 4)), doc_date: row.invoice_date, party_name: row.customer_name_snap || "نقدي", total_amount: Number(row.total_amount || 0), cogs_locked: 0, status: row.status, sha256_hash: row.id, attachments_count: 0, timeline: [], lines: [] })),
          ...(receipts.data || []).map((row: any) => ({ id: row.id, doc_number: row.receipt_number, doc_type: "PURCHASE_RECEIPT" as const, fiscal_year: Number(row.receipt_date?.slice(0, 4)), doc_date: row.receipt_date, party_name: "مورد", total_amount: 0, cogs_locked: 0, status: "RECEIVED", sha256_hash: row.id, attachments_count: 0, timeline: [], lines: [] })),
          ...(deliveries.data || []).map((row: any) => ({ id: row.id, doc_number: row.delivery_number, doc_type: "DELIVERY_POD" as const, fiscal_year: Number((row.delivered_at || row.created_at || "2026").slice(0, 4)), doc_date: row.delivered_at?.slice(0, 10) || toDate, party_name: "عميل", total_amount: 0, cogs_locked: 0, status: row.status, sha256_hash: row.id, attachments_count: row.proof_of_delivery_url ? 1 : 0, timeline: [], lines: [] })),
          ...(returns.data || []).map((row: any) => ({ id: row.id, doc_number: row.return_number, doc_type: "SALES_RETURN" as const, fiscal_year: Number(row.return_date?.slice(0, 4)), doc_date: row.return_date, party_name: "عميل", total_amount: Number(row.total_refund_amount || 0), cogs_locked: 0, status: "APPROVED", sha256_hash: row.id, attachments_count: 0, timeline: [], lines: [] })),
        ];
        setArchivedRecords(docs.sort((a, b) => b.doc_date.localeCompare(a.doc_date)));
      } catch (error) {
        setLoadError(error instanceof Error ? error.message : "تعذر تحميل الأرشيف للفترة المحددة");
      } finally {
        setLoading(false);
      }
    })();
  }, [fromDate, toDate, limitScale]);

  const filteredDocs = archivedRecords.filter((d) => {
    const matchesSearch =
      d.doc_number.toLowerCase().includes(searchTerm.toLowerCase()) ||
      d.party_name.includes(searchTerm) ||
      d.sha256_hash.includes(searchTerm);
    const matchesType = typeFilter === "ALL" || d.doc_type === typeFilter;
    return matchesSearch && matchesType;
  });

  return (
    <AppShell
      breadcrumbs={[
        { label: "الرئيسية", href: "/" },
        { label: "الأرشيف" },
      ]}
    >
      <div className="space-y-6">
        {/* Header */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold text-gray-900 flex items-center gap-2">
              <Archive className="w-7 h-7 text-primary" />
              الأرشيف
            </h1>
          </div>

          {(() => {
            const totalDocs = counts.invoices + counts.receipts + counts.deliveries + counts.returns;
            const isCapped = totalDocs > archivedRecords.length;
            return (
              <div className="flex flex-wrap items-center gap-2 text-xs font-bold text-muted">
                <span>
                  {loading
                    ? "جارٍ حساب المستندات…"
                    : isCapped
                    ? `يُعرض ${archivedRecords.length} من أصل ${totalDocs} مستند في الفترة المحددة`
                    : `إجمالي المستندات في الفترة: ${totalDocs} (${counts.invoices} فاتورة · ${counts.receipts} استلام · ${counts.returns} مرتجع · ${counts.deliveries} تسليم)`}
                </span>
                {!loading && isCapped && (
                  <Button size="sm" variant="outline" onClick={() => setLimitScale((s) => s + 1)}>
                    عرض المزيد
                  </Button>
                )}
              </div>
            );
          })()}
        </div>
        {loadError && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-xs font-bold text-red-800">{loadError}</p>}

        {/* Search & Filters */}
        <div className="bg-white p-4 rounded-xl border border-gray-200 shadow-xs flex flex-col md:flex-row items-center justify-between gap-4">
          <div className="relative flex-1 w-full">
            <Search className="w-4 h-4 text-gray-400 absolute right-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              placeholder="ابحث برقم المستند أو اسم العميل أو المورد..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="w-full pr-9 pl-4 py-2 border border-gray-300 rounded-lg text-sm focus:outline-hidden focus:border-primary focus:ring-1 focus:ring-primary"
            />
          </div>

          <div className="flex flex-wrap items-end gap-2 w-full md:w-auto">
            <label className="text-[11px] text-gray-600 font-bold flex-1 min-w-[130px] md:flex-none">من
              <input type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} className="block w-full mt-1 border border-gray-300 rounded-lg px-2.5 py-2 text-xs bg-white" />
            </label>
            <label className="text-[11px] text-gray-600 font-bold flex-1 min-w-[130px] md:flex-none">إلى
              <input type="date" value={toDate} onChange={(e) => setToDate(e.target.value)} className="block w-full mt-1 border border-gray-300 rounded-lg px-2.5 py-2 text-xs bg-white" />
            </label>

            <select
              value={typeFilter}
              onChange={(e) => setTypeFilter(e.target.value)}
              className="w-full md:w-auto border border-gray-300 rounded-lg px-3 py-2 text-xs font-semibold focus:outline-hidden focus:border-primary bg-white md:min-w-[150px]"
            >
              <option value="ALL">جميع أنواع المستندات</option>
              <option value="SALES_INVOICE">فاتورة مبيعات</option>
              <option value="PURCHASE_RECEIPT">إذن استلام مشتريات</option>
              <option value="DELIVERY_POD">سجل تسليم</option>
              <option value="SALES_RETURN">مرتجع مبيعات</option>
            </select>
          </div>
        </div>

        {/* Documents Table / Mobile Cards */}
        <div className="bg-white rounded-xl border border-gray-200 shadow-xs overflow-hidden">
          <div className="divide-y divide-gray-100 md:hidden">
            {loading && <p className="py-10 text-center text-xs text-gray-500">جاري تحميل المستندات للفترة المحددة...</p>}
            {!loading && filteredDocs.length === 0 && <p className="py-10 text-center text-xs text-gray-500">لا توجد مستندات في الفترة المحددة</p>}
            {!loading && filteredDocs.map((doc) => (
              <article key={doc.id} className="p-4 space-y-2.5 text-xs">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-mono font-bold text-gray-900 text-sm flex items-center gap-1.5">
                      <Lock className="w-3.5 h-3.5 text-gray-400 shrink-0" />
                      <span>{doc.doc_number}</span>
                    </div>
                    <div className="text-[11px] text-gray-500 mt-0.5">
                      {doc.doc_type === "SALES_INVOICE" ? "فاتورة مبيعات" : doc.doc_type === "PURCHASE_RECEIPT" ? "إذن استلام وتوريد" : doc.doc_type === "DELIVERY_POD" ? "سجل تسليم" : "مرتجع مبيعات"} · {doc.doc_date}
                    </div>
                  </div>
                  <strong className="font-mono font-bold text-gray-900 text-sm shrink-0">{formatCurrency(doc.total_amount)}</strong>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-gray-800 truncate">{doc.party_name}</span>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => setSelectedDoc(doc)}
                    className="text-xs flex items-center gap-1 h-8 shrink-0"
                  >
                    <Eye className="w-3.5 h-3.5 text-primary" />
                    <span>فتح الأرشيف</span>
                  </Button>
                </div>
              </article>
            ))}
          </div>
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-right text-xs">
              <thead className="bg-gray-50 border-b border-gray-200 text-gray-600 font-semibold">
                <tr>
                  <th className="py-3 px-4">رقم المستند والنوع</th>
                  <th className="py-3 px-4">العميل أو المورد</th>
                  <th className="py-3 px-4">تاريخ المستند</th>
                  <th className="py-3 px-4">القيمة الإجمالية</th>
                  <th className="py-3 px-4">تكلفة البضاعة وقتها</th>
                  <th className="py-3 px-4">الملفات المرفقة</th>
                  <th className="py-3 px-4">كود التحقق</th>
                  <th className="py-3 px-4">التفاصيل</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {loading && <tr><td colSpan={8} className="py-10 text-center text-gray-500">جاري تحميل المستندات للفترة المحددة...</td></tr>}
                {!loading && filteredDocs.length === 0 && <tr><td colSpan={8} className="py-10 text-center text-gray-500">لا توجد مستندات في الفترة المحددة</td></tr>}
                {filteredDocs.map((doc) => (
                  <tr key={doc.id} className="hover:bg-gray-50/70 transition-colors">
                    <td className="py-3.5 px-4 font-mono">
                      <div className="font-bold text-gray-900 text-sm flex items-center gap-1.5">
                        <Lock className="w-3.5 h-3.5 text-gray-400" />
                        {doc.doc_number}
                      </div>
                      <span className="text-[11px] text-gray-500 font-sans">
                        {doc.doc_type === "SALES_INVOICE" ? "فاتورة مبيعات" : doc.doc_type === "PURCHASE_RECEIPT" ? "إذن استلام وتوريد" : doc.doc_type === "DELIVERY_POD" ? "سجل تسليم" : "مرتجع مبيعات"}
                      </span>
                    </td>
                    <td className="py-3.5 px-4 font-bold text-gray-800">
                      {doc.party_name}
                    </td>
                    <td className="py-3.5 px-4 font-mono text-gray-600">
                      {doc.doc_date}
                    </td>
                    <td className="py-3.5 px-4 font-mono font-bold text-gray-900 text-sm">
                      {formatCurrency(doc.total_amount)}
                    </td>
                    <td className="py-3.5 px-4 font-mono text-gray-600">
                      {formatCurrency(doc.cogs_locked)}
                    </td>
                    <td className="py-3.5 px-4">
                      <span className="inline-flex items-center gap-1 text-[11px] text-blue-700 bg-blue-50 px-2 py-0.5 rounded-md border border-blue-200 font-medium">
                        <Paperclip className="w-3 h-3" />
                        {doc.attachments_count} وثائق مؤرشفة
                      </span>
                    </td>
                    <td className="py-3.5 px-4 font-mono text-gray-400 text-[10px]">
                      {doc.sha256_hash.substring(0, 16)}...
                    </td>
                    <td className="py-3.5 px-4">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => setSelectedDoc(doc)}
                        className="text-xs flex items-center gap-1 h-8"
                      >
                        <Eye className="w-3.5 h-3.5 text-primary" />
                        <span>فتح الأرشيف</span>
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* Document Deep Viewer Modal */}
      {selectedDoc && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4">
          <div className="bg-white rounded-2xl border border-gray-200 shadow-2xl w-full max-w-3xl max-h-[90vh] overflow-y-auto animate-in fade-in zoom-in-95">
            {/* Modal Header */}
            <div className="sticky top-0 bg-white/95 backdrop-blur-xs flex items-center justify-between p-5 border-b border-gray-200 z-10">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-lg bg-orange-50 border border-orange-100 flex items-center justify-center text-primary">
                  <Archive className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-bold text-gray-900 text-lg flex items-center gap-2">
                    <span>مستند محفوظ: {selectedDoc.doc_number}</span>
                    <span className="text-xs bg-emerald-100 text-emerald-800 px-2.5 py-0.5 rounded-full font-bold">
                      مش قابل للتعديل
                    </span>
                  </h3>
                  <span className="text-xs text-gray-500 font-mono">
                    كود التحقق: {selectedDoc.sha256_hash}
                  </span>
                </div>
              </div>
              <button
                onClick={() => setSelectedDoc(null)}
                className="text-gray-400 hover:text-gray-600 p-1 rounded-lg"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 space-y-6">
              {/* Meta Grid */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 bg-gray-50 p-4 rounded-xl border border-gray-200 text-xs">
                <div>
                  <span className="text-gray-500 block">العميل أو المورد:</span>
                  <span className="font-bold text-gray-900 text-sm mt-0.5 block">
                    {selectedDoc.party_name}
                  </span>
                </div>
                <div>
                  <span className="text-gray-500 block">تاريخ التسجيل:</span>
                  <span className="font-bold text-gray-900 text-sm mt-0.5 block font-mono">
                    {selectedDoc.doc_date}
                  </span>
                </div>
                <div>
                  <span className="text-gray-500 block">القيمة الإجمالية:</span>
                  <span className="font-bold text-primary text-sm mt-0.5 block font-mono">
                    {formatCurrency(selectedDoc.total_amount)}
                  </span>
                </div>
                <div>
                  <span className="text-gray-500 block">التكلفة التاريخية (COGS):</span>
                  <span className="font-bold text-gray-800 text-sm mt-0.5 block font-mono">
                    {formatCurrency(selectedDoc.cogs_locked)}
                  </span>
                </div>
              </div>

              {/* Items Breakdown */}
              <div>
                <h4 className="text-xs font-bold text-gray-700 uppercase tracking-wider mb-2">
                  تفاصيل الفاتورة وقت اعتمادها
                </h4>
                <div className="border border-gray-200 rounded-lg overflow-hidden">
                  <table className="w-full text-right text-xs">
                    <thead className="bg-gray-100 text-gray-600 font-semibold">
                      <tr>
                        <th className="py-2.5 px-3">الصنف</th>
                        <th className="py-2.5 px-3">الكمية المسجلة</th>
                        <th className="py-2.5 px-3">سعر الوحدة</th>
                        <th className="py-2.5 px-3">تكلفة الوحدة وقتها</th>
                        <th className="py-2.5 px-3">الإجمالي</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100 font-mono">
                      {selectedDoc.lines.map((l, i) => (
                        <tr key={i}>
                          <td className="py-2.5 px-3 font-sans font-bold text-gray-900">
                            {l.product_name}
                          </td>
                          <td className="py-2.5 px-3 font-bold">
                            {l.quantity} {l.unit}
                          </td>
                          <td className="py-2.5 px-3">{formatCurrency(l.unit_price)}</td>
                          <td className="py-2.5 px-3 text-gray-500">
                            {formatCurrency(l.unit_cost)}
                          </td>
                          <td className="py-2.5 px-3 font-bold text-gray-900">
                            {formatCurrency(l.total)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Event Timeline */}
              <div>
                <h4 className="text-xs font-bold text-gray-700 uppercase tracking-wider mb-3">
                  كل التغييرات اللي حصلت على المستند
                </h4>
                <div className="space-y-4 relative pr-4 border-r-2 border-orange-200 mr-2">
                  {selectedDoc.timeline.map((evt, idx) => (
                    <div key={idx} className="relative">
                      <div className="w-3 h-3 rounded-full bg-primary absolute -right-[23px] top-1 border-2 border-white ring-2 ring-primary/30" />
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="font-bold text-gray-900 text-xs">{evt.title}</span>
                          <span className="text-[11px] font-mono text-gray-400">
                            {evt.timestamp}
                          </span>
                        </div>
                        <div className="text-[11px] text-gray-500 mt-0.5">
                          بواسطة: <span className="font-semibold text-gray-700">{evt.user}</span>
                        </div>
                        <p className="text-xs text-gray-600 mt-1 bg-gray-50 p-2 rounded-md border border-gray-100 leading-relaxed">
                          {evt.description}
                        </p>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Actions Footer */}
              <div className="flex items-center justify-between pt-4 border-t border-gray-100">
                <span className="text-xs text-gray-400 font-mono">
                  رقم الأرشيف: {selectedDoc.id}
                </span>

                <div className="flex items-center gap-2">
                  <Button
                    variant="outline"
                    onClick={() => window.print()}
                    className="flex items-center gap-1.5 text-xs"
                  >
                    <Printer className="w-4 h-4 text-gray-600" />
                    <span>طباعة المستند التاريخي</span>
                  </Button>
                  <Button
                    onClick={() => {
                      const previousTitle = document.title;
                      document.title = `أرشيف_${selectedDoc.id}`;
                      window.addEventListener("afterprint", () => { document.title = previousTitle; }, { once: true });
                      window.print();
                    }}
                    className="bg-primary hover:bg-primary-hover text-white flex items-center gap-1.5 text-xs"
                  >
                    <Download className="w-4 h-4" />
                    <span>طباعة / حفظ PDF</span>
                  </Button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </AppShell>
  );
}
