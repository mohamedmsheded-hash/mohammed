"use client";

import React, { useEffect, useState } from "react";
import {
  History,
  Search,
  Filter,
  ShieldCheck,
  Lock,
  Eye,
  Calendar,
  UserCheck,
  FileCode,
  Tag,
  AlertTriangle,
  X,
  ArrowRight,
  Database,
} from "lucide-react";
import { AppShell } from "@/components/layout/app-shell";
import { StatCard } from "@/components/ui/stat-card";
import { Button } from "@/components/ui/button";
import { createClient } from "@/lib/supabase/client";
import { useRealtimeRefresh } from "@/lib/supabase/realtime";
import { auditActionLabel, auditEntityLabel, auditFieldDisplays, auditRoleLabel, auditSummary } from "@/lib/audit-display";

interface AuditLogRow {
  id: string;
  created_at: string;
  user_name: string;
  user_role: string;
  ip_address: string;
  action: string;
  action_label_ar: string;
  entity_name: string;
  summary: string;
  old_values?: Record<string, any>;
  new_values: Record<string, any>;
}

const initialAuditLogs: AuditLogRow[] = [];

export default function ActivityPage() {
  const [logs, setLogs] = useState<AuditLogRow[]>(initialAuditLogs);
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState("");
  const [actionFilter, setActionFilter] = useState("ALL");
  const [selectedLog, setSelectedLog] = useState<AuditLogRow | null>(null);
  const [loadError, setLoadError] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);

  const loadLogs = async (silent = false) => {
    if (!silent) setLoading(true);
    setLoadError("");
    try {
    const supabase = createClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) {
      setLogs([]);
      setLoading(false);
      return;
    }
    const { data: profile } = await supabase.from("profiles").select("organization_id").eq("id", user.id).single();
    if (!profile) {
      setLogs([]);
      setLoading(false);
      return;
    }
    const [{ data: auditLogs, error }, { data: profiles, error: profilesError }, { data: products }, { data: warehouses }, { data: units }] = await Promise.all([
      supabase.from("audit_logs").select("*").eq("organization_id", profile.organization_id).order("created_at", { ascending: false }).limit(200),
      supabase.from("profiles").select("id,full_name,role_code").eq("organization_id", profile.organization_id),
      supabase.from("products").select("id,name_ar").eq("organization_id", profile.organization_id),
      supabase.from("warehouses").select("id,name_ar").eq("organization_id", profile.organization_id),
      supabase.from("units").select("id,name_ar"),
    ]);
    if (error || profilesError) {
      setLoadError("تعذر تحميل سجل الحركات. تحقق من الاتصال والصلاحيات ثم أعد المحاولة.");
      setLogs([]);
      setLoading(false);
      return;
    }
    const users = new Map((profiles || []).map((item) => [item.id, item]));
    const roleNames = new Map((profiles || []).map((item: any) => [item.role_code, item.role_code]));
    const productNames = new Map((products || []).map((item: any) => [item.id, item.name_ar]));
    const warehouseNames = new Map((warehouses || []).map((item: any) => [item.id, item.name_ar]));
    const unitNames = new Map((units || []).map((item: any) => [item.id, item.name_ar]));
    const enrichPayload = (payload: Record<string, any> | undefined) => {
      if (!payload) return undefined;
      const enriched = { ...payload };
      (["product_id"] as string[]).forEach((key) => {
        if (typeof enriched[key] === "string") enriched[key] = productNames.get(enriched[key]) || enriched[key];
      });
      (["warehouse_id", "warehouse_from", "warehouse_to"] as string[]).forEach((key) => {
        if (typeof enriched[key] === "string") enriched[key] = warehouseNames.get(enriched[key]) || enriched[key];
      });
      if (typeof enriched.entered_unit_id === "string") {
        enriched.entered_unit_id = unitNames.get(enriched.entered_unit_id) || enriched.entered_unit_id;
      }
      return enriched;
    };
    setLogs((auditLogs || []).map((log) => {
      const actor = users.get(log.user_id);
      const changes = enrichPayload(log.new_values && typeof log.new_values === "object" ? log.new_values : {}) || {};
      const oldValues = enrichPayload(log.old_values && typeof log.old_values === "object" ? log.old_values : undefined);
      return {
        id: log.id,
        created_at: new Date(log.created_at).toLocaleString("ar-EG-u-nu-latn"),
        user_name: actor?.full_name || "مستخدم غير معروف",
        user_role: auditRoleLabel(actor?.role_code || "", roleNames.get(actor?.role_code || "")),
        ip_address: log.ip_address || "-",
        action: log.action,
        action_label_ar: auditActionLabel(log.action),
        entity_name: auditEntityLabel(log.entity_name),
        summary: auditSummary(log.action, log.entity_name, changes, oldValues),
        old_values: oldValues,
        new_values: changes,
      };
    }));
    } catch (error) {
      setLogs([]);
      setLoadError(error instanceof Error ? error.message : "تعذر تحميل سجل الحركات. تحقق من الاتصال والصلاحيات ثم أعد المحاولة.");
    } finally {
      setLoading(false);
    }
  };

  useRealtimeRefresh(["audit_logs", "profiles"], () => loadLogs(true));
  useEffect(() => {
    void loadLogs();
  }, []);

  const filteredLogs = logs.filter((l) => {
    const matchesSearch =
      l.summary.includes(searchTerm) ||
      l.user_name.includes(searchTerm) ||
      l.ip_address.includes(searchTerm);
    const matchesAction = actionFilter === "ALL" || l.action === actionFilter;
    return matchesSearch && matchesAction;
  });

  const totalPages = Math.max(1, Math.ceil(filteredLogs.length / pageSize));
  const currentPage = Math.min(page, totalPages);
  const paginatedLogs = filteredLogs.slice((currentPage - 1) * pageSize, currentPage * pageSize);

  const getActionBadgeColor = (action: string) => {
    switch (action) {
      case "APPROVE":
        return "bg-emerald-50 text-emerald-800 border-emerald-200";
      case "PRICE_CHANGE":
        return "bg-purple-50 text-purple-800 border-purple-200";
      case "SALES_RETURN":
        return "bg-amber-50 text-amber-800 border-amber-200";
      case "IMPORT_EXCEL":
        return "bg-slate-100 text-slate-800 border-slate-300";
      default:
        return "bg-gray-100 text-gray-800 border-gray-200";
    }
  };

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
              السجل ده بيحفظ العمليات المهمة ومش ممكن يتعدل أو يتمسح. كمان بيوضح مين عمل العملية وإيه اللي اتغير.
            </p>
          </div>
        </div>

        {loadError && <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-bold text-rose-800">{loadError}</p>}

        {/* KPIs */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <StatCard
            title="عدد الحركات المسجلة"
            value={loading ? "—" : logs.length}
            subtitle="حركات محفوظة في النظام"
            icon={Database}
            color="primary"
          />
          <StatCard
            title="فواتير اتعتمدت"
            value={loading ? "—" : logs.filter((l) => l.action === "APPROVE").length}
            subtitle="اتسجلت في الحسابات واتحسبت تكلفتها"
            icon={Lock}
            color="success"
          />
          <StatCard
            title="تغييرات الأسعار"
            value={loading ? "—" : logs.filter((l) => l.action === "PRICE_CHANGE").length}
            subtitle="متابعة فرق السعر والتكلفة"
            icon={Tag}
            color="warning"
          />
          <StatCard
            title="تحويلات المخزون"
            value={loading ? "—" : logs.filter((l) => l.action === "TRANSFER_STOCK").length}
            subtitle="نقل الصنف بين المخازن"
            icon={ArrowRight}
            color="neutral"
          />
          <StatCard
            title="تعديلات المخزون والمرتجعات"
            value={loading ? "—" : logs.filter((l) => l.action === "SALES_RETURN").length}
            subtitle="مرتجعات المبيعات"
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
              placeholder="ابحث في تفاصيل الحركة أو اسم الموظف أو رقم السجل..."
              value={searchTerm}
              onChange={(e) => { setSearchTerm(e.target.value); setPage(1); }}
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
            {filteredLogs.length === 0 && (
              <p className="py-8 text-center text-xs text-gray-500">
                {loading ? "جاري تحميل سجل الحركات..." : "لا توجد حركات مسجلة"}
              </p>
            )}
            {paginatedLogs.map((log) => (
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
                {filteredLogs.length === 0 && <tr><td colSpan={6} className="py-8 text-center text-gray-500">{loading ? "بنحمّل سجل الحركات..." : "مفيش حركات مسجلة لحد دلوقتي"}</td></tr>}
                {paginatedLogs.map((log) => (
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
          {filteredLogs.length > 0 && (
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-t border-gray-200 bg-gray-50/70 px-4 py-3 text-xs">
              <div className="flex items-center gap-2 text-gray-600">
                <span>
                  عرض <strong>{(currentPage - 1) * pageSize + 1}</strong> إلى <strong>{Math.min(currentPage * pageSize, filteredLogs.length)}</strong> من أصل <strong>{filteredLogs.length}</strong> حركة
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
                  disabled={currentPage <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                >
                  السابق
                </Button>
                <span className="font-bold text-gray-700">صفحة {currentPage} من {totalPages}</span>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={currentPage >= totalPages}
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

              {/* Values before and after the change */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs font-mono">
                {/* Old Values */}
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

                {/* New Values */}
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
