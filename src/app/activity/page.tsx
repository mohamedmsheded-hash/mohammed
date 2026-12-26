"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  History,
  Search,
  Filter,
  ShieldCheck,
  Lock,
  FileCode,
  Tag,
  X,
  ArrowRight,
  Database,
  RefreshCw,
} from "lucide-react";
import { AppShell } from "@/components/layout/app-shell";
import { StatCard } from "@/components/ui/stat-card";
import { Button } from "@/components/ui/button";
import { useRealtimeRefresh } from "@/lib/supabase/realtime";
import { auditFieldDisplays } from "@/lib/audit-display";
import {
  getActivityLogsPageAction,
  type ActivityCounters,
  type ActivityLogPageRow,
} from "@/server/actions/activity";

const EMPTY_COUNTERS: ActivityCounters = {
  total: 0,
  approved: 0,
  priceChanges: 0,
  transfers: 0,
  returns: 0,
};

export default function ActivityPage() {
  const [logs, setLogs] = useState<ActivityLogPageRow[]>([]);
  const [counters, setCounters] = useState<ActivityCounters>(EMPTY_COUNTERS);
  const [filteredTotal, setFilteredTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState("");
  const [actionFilter, setActionFilter] = useState("ALL");
  const [selectedLog, setSelectedLog] = useState<ActivityLogPageRow | null>(null);
  const [loadError, setLoadError] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);

  const loadLogs = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    setLoadError("");
    try {
      const result = await getActivityLogsPageAction({
        page,
        pageSize,
        actionFilter,
      });
      if (!result.success) {
        setLoadError(result.error);
        setLogs([]);
        setFilteredTotal(0);
        return;
      }
      setLogs(result.rows);
      setFilteredTotal(result.filteredTotal);
      setCounters(result.counters);
    } catch (error) {
      setLogs([]);
      setFilteredTotal(0);
      setLoadError(
        error instanceof Error && /[\u0600-\u06FF]/.test(error.message)
          ? error.message
          : "تعذر تحميل سجل الحركات. تحقق من الاتصال والصلاحيات ثم أعد المحاولة."
      );
    } finally {
      setLoading(false);
    }
  }, [actionFilter, page, pageSize]);

  useRealtimeRefresh(["audit_logs", "profiles"], () => loadLogs(true));
  useEffect(() => {
    void loadLogs();
  }, [loadLogs]);

  const trimmedSearch = searchTerm.trim();
  const displayedLogs = trimmedSearch
    ? logs.filter((l) =>
        l.summary.includes(trimmedSearch) ||
        l.user_name.includes(trimmedSearch) ||
        l.action_label_ar.includes(trimmedSearch) ||
        l.ip_address.includes(trimmedSearch)
      )
    : logs;

  const totalPages = Math.max(1, Math.ceil(filteredTotal / pageSize));
  const currentPage = Math.min(page, totalPages);

  const getActionBadgeColor = (action: string) => {
    switch (action) {
      case "APPROVE":
        return "bg-emerald-50 text-emerald-800 border-emerald-200";
      case "PRICE_CHANGE":
        return "bg-purple-50 text-purple-800 border-purple-200";
      case "SALES_RETURN":
        return "bg-amber-50 text-amber-800 border-amber-200";
      case "IMPORT_EXCEL":
      case "EXCEL_IMPORT_PRODUCTS":
      case "EXCEL_IMPORT_OPENING_STOCK":
        return "bg-slate-100 text-slate-800 border-slate-300";
      default:
        return "bg-gray-100 text-gray-800 border-gray-200";
    }
  };

  const counterValue = (n: number) =>
    loading ? <span className="inline-block h-6 w-12 animate-pulse rounded bg-gray-200 align-middle" aria-label="جارٍ التحميل" /> : n;

  return (
    <AppShell
      breadcrumbs={[
        { label: "الرئيسية", href: "/" },
        { label: "سجل الحركات والتغييرات" },
      ]}
    >
      <div className="space-y-6">
        {/* Header */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold text-gray-900 flex items-center gap-2">
              <History className="w-7 h-7 text-primary" />
              كل الحركات والتغييرات على النظام
            </h1>
            <p className="text-sm text-gray-500 mt-1">
              السجل يحفظ العمليات المهمة دون قابلية للتعديل أو الحذف، ويوضح المنفّذ وتفاصيل التغيير.
            </p>
          </div>
          <Button variant="outline" size="sm" onClick={() => void loadLogs(false)} disabled={loading}>
            <RefreshCw className={`w-4 h-4 ${loading ? "animate-spin" : ""}`} />
            <span>تحديث السجل</span>
          </Button>
        </div>

        {loadError && (
          <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-bold text-rose-800">
            <span>{loadError}</span>
            <Button size="sm" variant="outline" onClick={() => void loadLogs(false)}>
              إعادة المحاولة
            </Button>
          </div>
        )}

        {/* KPIs */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
          <StatCard
            title="عدد الحركات المسجلة"
            value={counterValue(counters.total)}
            subtitle={loading ? "جارٍ حساب الإجمالي…" : "حركات محفوظة في النظام"}
            icon={Database}
            color="primary"
          />
          <StatCard
            title="فواتير معتمدة"
            value={counterValue(counters.approved)}
            subtitle={loading ? "جارٍ التحميل…" : "مسجلة في الحسابات والمخزون"}
            icon={Lock}
            color="success"
          />
          <StatCard
            title="تغييرات الأسعار"
            value={counterValue(counters.priceChanges)}
            subtitle={loading ? "جارٍ التحميل…" : "متابعة فرق السعر والتكلفة"}
            icon={Tag}
            color="warning"
          />
          <StatCard
            title="تحويلات المخزون"
            value={counterValue(counters.transfers)}
            subtitle={loading ? "جارٍ التحميل…" : "نقل الأصناف بين المخازن"}
            icon={ArrowRight}
            color="neutral"
          />
          <StatCard
            title="تعديلات المخزون والمرتجعات"
            value={counterValue(counters.returns)}
            subtitle={loading ? "جارٍ التحميل…" : "مرتجعات المبيعات"}
            icon={ShieldCheck}
            color="neutral"
          />
        </div>

        {/* Search & Filter */}
        <div className="bg-white p-4 rounded-xl border border-gray-200 shadow-xs flex flex-col md:flex-row items-center justify-between gap-4">
          <div className="relative flex-1 w-full">
            <Search className="w-4 h-4 text-gray-400 absolute right-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              placeholder="ابحث في تفاصيل الصفحة الحالية أو اسم الموظف أو نوع العملية…"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="w-full pr-9 pl-4 py-2 border border-gray-300 rounded-lg text-sm focus:outline-hidden focus:border-primary focus:ring-1 focus:ring-primary"
            />
          </div>

          <div className="flex items-center gap-2 w-full md:w-auto">
            <Filter className="w-4 h-4 text-gray-400" />
            <select
              value={actionFilter}
              onChange={(e) => { setActionFilter(e.target.value); setPage(1); }}
              className="border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-hidden focus:border-primary bg-white min-w-[170px]"
            >
              <option value="ALL">جميع أنواع العمليات</option>
              <option value="APPROVE">اعتماد فاتورة</option>
              <option value="CANCEL_DRAFT_INVOICE">إلغاء مسودة فاتورة</option>
              <option value="CREATE_RESERVATION">إنشاء حجز</option>
              <option value="ADJUST_STOCK">تسوية مخزون</option>
              <option value="TRANSFER_STOCK">تحويل بين المخازن</option>
              <option value="CREATE_SUPPLIER_TX">حركة / إشعار مورد</option>
              <option value="CANCEL_SUPPLIER_TX">إلغاء حركة مورد</option>
              <option value="UPDATE_ORG_SETTINGS">تحديث إعدادات الشركة</option>
              <option value="RESTORE_FULL_BACKUP">استعادة نسخة احتياطية</option>
              <option value="EXPORT_FULL_BACKUP">تصدير نسخة احتياطية</option>
              <option value="PRICE_CHANGE">تغيير سعر</option>
              <option value="SALES_RETURN">مرتجع مبيعات</option>
              <option value="IMPORT_EXCEL">استيراد Excel</option>
            </select>
          </div>
        </div>

        {/* Audit Logs Table / Mobile Cards */}
        <div className="bg-white rounded-xl border border-gray-200 shadow-xs overflow-hidden">
          <div className="divide-y divide-gray-100 md:hidden">
            {loading && (
              <div className="space-y-3 p-4" aria-label="جارٍ تحميل سجل الحركات">
                {[1, 2, 3, 4].map((idx) => (
                  <div key={idx} className="space-y-2 rounded-lg border border-gray-100 p-3">
                    <div className="h-4 w-28 animate-pulse rounded bg-gray-200" />
                    <div className="h-3 w-full animate-pulse rounded bg-gray-100" />
                  </div>
                ))}
              </div>
            )}
            {!loading && displayedLogs.length === 0 && (
              <p className="py-8 text-center text-xs text-gray-500">لا توجد حركات مسجلة</p>
            )}
            {!loading && displayedLogs.map((log) => (
              <article key={log.id} className="p-4 space-y-2 text-xs">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <span className={`inline-block px-2 py-0.5 rounded-full text-[10px] font-bold border ${getActionBadgeColor(log.action)}`}>
                      {log.action_label_ar}
                    </span>
                    <div className="font-bold text-gray-900 mt-1 truncate">{log.user_name} · <span className="font-normal text-gray-500">{log.user_role}</span></div>
                  </div>
                  <span className="text-[10px] font-mono text-gray-400 shrink-0">{log.created_at}</span>
                </div>
                <p className="text-gray-700 leading-relaxed">{log.summary}</p>
                <div className="flex justify-end">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => setSelectedLog(log)}
                    className="text-xs flex items-center gap-1 h-8"
                  >
                    <FileCode className="w-3.5 h-3.5 text-primary" />
                    <span>عرض التفاصيل</span>
                  </Button>
                </div>
              </article>
            ))}
          </div>
          <div role="region" aria-label="سجل الحركات" tabIndex={0} className="hidden md:block overflow-x-auto focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand">
            <table className="w-full min-w-[920px] text-right text-xs">
              <thead className="bg-gray-50 border-b border-gray-200 text-gray-600 font-semibold">
                <tr>
                  <th className="py-3 px-4">الوقت وعنوان الاتصال</th>
                  <th className="py-3 px-4">الموظف ووظيفته</th>
                  <th className="py-3 px-4">نوع العملية</th>
                  <th className="py-3 px-4">نوع البيانات</th>
                  <th className="py-3 px-4">تفاصيل الحركة</th>
                  <th className="sticky left-0 z-10 bg-gray-50 px-4 py-3">التغييرات قبل وبعد</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {loading && [1, 2, 3, 4, 5, 6].map((idx) => (
                  <tr key={idx}>
                    <td className="py-3.5 px-4"><div className="h-4 w-32 animate-pulse rounded bg-gray-200" /></td>
                    <td className="py-3.5 px-4"><div className="h-4 w-24 animate-pulse rounded bg-gray-200" /></td>
                    <td className="py-3.5 px-4"><div className="h-5 w-20 animate-pulse rounded-full bg-gray-200" /></td>
                    <td className="py-3.5 px-4"><div className="h-4 w-20 animate-pulse rounded bg-gray-100" /></td>
                    <td className="py-3.5 px-4"><div className="h-4 w-64 animate-pulse rounded bg-gray-100" /></td>
                    <td className="py-3.5 px-4"><div className="h-7 w-24 animate-pulse rounded bg-gray-200" /></td>
                  </tr>
                ))}
                {!loading && displayedLogs.length === 0 && (
                  <tr><td colSpan={6} className="py-8 text-center text-gray-500">لا توجد حركات مسجلة مطابقة للبحث.</td></tr>
                )}
                {!loading && displayedLogs.map((log) => (
                  <tr key={log.id} className="hover:bg-gray-50/70 transition-colors">
                    <td className="py-3.5 px-4 font-mono">
                      <div className="font-bold text-gray-900 text-xs">{log.created_at}</div>
                      <div className="text-gray-400 text-[11px]">عنوان الاتصال: {log.ip_address}</div>
                    </td>
                    <td className="py-3.5 px-4">
                      <div className="font-bold text-gray-900">{log.user_name}</div>
                      <div className="text-gray-500 text-[11px]">{log.user_role}</div>
                    </td>
                    <td className="py-3.5 px-4">
                      <span
                        className={`inline-block px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${getActionBadgeColor(
                          log.action
                        )}`}
                      >
                        {log.action_label_ar}
                      </span>
                    </td>
                    <td className="py-3.5 px-4 font-mono text-gray-600">
                      <div>{log.entity_name}</div>
                    </td>
                    <td className="py-3.5 px-4 text-gray-800 font-medium max-w-md">
                      {log.summary}
                    </td>
                    <td className="sticky left-0 z-10 bg-white px-4 py-3.5 shadow-[4px_0_12px_rgba(25,42,65,0.08)]">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => setSelectedLog(log)}
                        className="text-xs flex items-center gap-1 h-8"
                      >
                        <FileCode className="w-3.5 h-3.5 text-primary" />
                        <span>عرض التفاصيل</span>
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {filteredTotal > 0 && (
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-t border-gray-200 bg-gray-50/70 px-4 py-3 text-xs">
              <div className="flex items-center gap-2 text-gray-600">
                <span>
                  عرض <strong>{(currentPage - 1) * pageSize + 1}</strong> إلى <strong>{Math.min(currentPage * pageSize, filteredTotal)}</strong> من أصل <strong>{filteredTotal}</strong> حركة
                </span>
                <select
                  aria-label="عدد الصفوف في الصفحة"
                  value={pageSize}
                  onChange={(e) => { setPageSize(Number(e.target.value)); setPage(1); }}
                  className="rounded border border-gray-300 bg-white px-2 py-1 font-bold"
                >
                  <option value={25}>25 / صفحة</option>
                  <option value={50}>50 / صفحة</option>
                  <option value={100}>100 / صفحة</option>
                </select>
              </div>
              <div className="flex items-center gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  disabled={currentPage <= 1 || loading}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                >
                  السابق
                </Button>
                <span className="font-bold text-gray-700">صفحة {currentPage} من {totalPages}</span>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={currentPage >= totalPages || loading}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                >
                  التالي
                </Button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Change details modal */}
      {selectedLog && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4">
          <div className="bg-white rounded-2xl border border-gray-200 shadow-2xl w-full max-w-2xl max-h-[90vh] overflow-y-auto animate-in fade-in zoom-in-95">
            <div className="flex items-center justify-between p-5 border-b border-gray-200 bg-gray-50/50">
              <div className="flex items-center gap-2">
                <FileCode className="w-5 h-5 text-primary" />
                <h3 className="font-bold text-gray-900 text-base">
                  التغييرات المسجلة: {selectedLog.action_label_ar}
                </h3>
              </div>
              <button
                onClick={() => setSelectedLog(null)}
                className="text-gray-400 hover:text-gray-600 p-1 rounded-lg"
                aria-label="إغلاق"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 space-y-4">
              <div className="bg-gray-50 p-3 rounded-lg border border-gray-200 text-xs space-y-1">
                <div>
                  <span className="font-bold text-gray-600">الموظف:</span> {selectedLog.user_name} ({selectedLog.user_role})
                </div>
                <div>
                  <span className="font-bold text-gray-600">الوقت:</span> {selectedLog.created_at} | <span className="font-bold text-gray-600">عنوان الاتصال:</span> {selectedLog.ip_address}
                </div>
                <div>
                  <span className="font-bold text-gray-600">ملخص الحركة:</span> {selectedLog.summary}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs font-mono">
                <div className="space-y-1">
                  <span className="font-bold text-rose-700 font-sans block">
                    قبل التغيير:
                  </span>
                  <div className="bg-rose-50/70 border border-rose-200 rounded-lg p-3 overflow-x-auto min-h-[140px] text-rose-950">
                    {auditFieldDisplays(selectedLog.old_values).length > 0 ? auditFieldDisplays(selectedLog.old_values).map((field) => (
                      <div key={field.label} className="flex justify-between gap-3 py-1">
                        <strong className="font-sans">{field.label}</strong><span>{field.value}</span>
                      </div>
                    )) : (
                      <span className="text-gray-400 italic font-sans text-xs">
                        لا توجد تفاصيل سابقة قابلة للعرض.
                      </span>
                    )}
                  </div>
                </div>

                <div className="space-y-1">
                  <span className="font-bold text-emerald-700 font-sans block">
                    بعد التغيير:
                  </span>
                  <div className="bg-emerald-50/70 border border-emerald-200 rounded-lg p-3 overflow-x-auto min-h-[140px] text-emerald-950">
                    {auditFieldDisplays(selectedLog.new_values).length > 0 ? auditFieldDisplays(selectedLog.new_values).map((field) => (
                      <div key={field.label} className="flex justify-between gap-3 py-1">
                        <strong className="font-sans">{field.label}</strong><span>{field.value}</span>
                      </div>
                    )) : (
                      <span className="text-gray-500 font-sans text-xs">تم تسجيل الحركة دون تفاصيل إضافية قابلة للعرض.</span>
                    )}
                  </div>
                </div>
              </div>

              <div className="flex justify-end pt-3 border-t border-gray-100">
                <Button onClick={() => setSelectedLog(null)} variant="outline">
                  إغلاق
                </Button>
              </div>
            </div>
          </div>
        </div>
      )}
    </AppShell>
  );
}
