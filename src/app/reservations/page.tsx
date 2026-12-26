"use client";

import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { BookmarkCheck, Search } from "lucide-react";
import { AppShell } from "@/components/layout/app-shell";
import { StatusBadge } from "@/components/ui/status-badge";
import { createClient } from "@/lib/supabase/client";
import { formatCurrency, formatDate } from "@/lib/utils";
import { ARABIC_PLURALS, formatArabicCount } from "@/lib/arabic";

interface ReservationRow {
  id: string;
  reservation_number: string;
  qr_token: string;
  reservation_date: string;
  status: string;
  total_amount: number;
  remaining_amount: number;
  customer: { name_ar: string } | null;
}

function ReservationsContent() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [rows, setRows] = useState<ReservationRow[]>([]);
  const [totalCount, setTotalCount] = useState<number>(0);
  const [limit, setLimit] = useState<number>(200);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState(() => searchParams.get("q") || "");
  const [statusFilter, setStatusFilter] = useState<string>(() => searchParams.get("status") || "ALL");

  const syncUrlParams = (nextSearch: string, nextStatus: string) => {
    const params = new URLSearchParams();
    if (nextSearch.trim()) params.set("q", nextSearch.trim());
    if (nextStatus && nextStatus !== "ALL") params.set("status", nextStatus);
    const qs = params.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  };

  useEffect(() => {
    void (async () => {
      setLoading(true);
      const supabase = createClient();
      const { data, count } = await supabase
        .from("reservations")
        .select("id,reservation_number,qr_token,reservation_date,status,total_amount,remaining_amount,customer:customers!reservations_customer_id_fkey(name_ar)", { count: "exact" })
        .order("created_at", { ascending: false })
        .limit(limit);
      setRows((data || []).map((row: any) => ({
        ...row,
        customer: Array.isArray(row.customer) ? row.customer[0] || null : row.customer || null,
      })) as ReservationRow[]);
      setTotalCount(count ?? (data || []).length);
      setLoading(false);
    })();
  }, [limit]);

  const counts = {
    ALL: rows.length,
    RESERVED: rows.filter((r) => r.status === "RESERVED").length,
    PARTIAL_DELIVERY: rows.filter((r) => r.status === "PARTIAL_DELIVERY").length,
    COMPLETED: rows.filter((r) => r.status === "COMPLETED").length,
    CANCELLED: rows.filter((r) => r.status === "CANCELLED").length,
  };

  const filtered = rows.filter((row) => {
    const query = search.trim().toLowerCase();
    const matchesSearch = !query || row.reservation_number.toLowerCase().includes(query) || row.customer?.name_ar?.toLowerCase().includes(query);
    const matchesStatus = statusFilter === "ALL" || row.status === statusFilter;
    return matchesSearch && matchesStatus;
  });

  const statusTabs = [
    { key: "ALL", label: "الكل", count: counts.ALL },
    { key: "RESERVED", label: "محجوز", count: counts.RESERVED },
    { key: "PARTIAL_DELIVERY", label: "صرف جزئي", count: counts.PARTIAL_DELIVERY },
    { key: "COMPLETED", label: "تم الصرف", count: counts.COMPLETED },
    { key: "CANCELLED", label: "ملغية", count: counts.CANCELLED },
  ];

  return (
    <AppShell title="الحجوزات" breadcrumb="المبيعات والحجوزات">
      <div className="space-y-6">
        <div>
          <h1 className="text-xl md:text-2xl font-extrabold flex items-center gap-2">
            <BookmarkCheck className="w-6 h-6 text-brand" />
            الحجوزات المحجوزة
          </h1>
          <p className="text-xs text-muted mt-1">
            {loading
              ? "جارٍ حساب إجمالي الحجوزات…"
              : totalCount > rows.length
              ? `يُعرض أحدث ${formatArabicCount(rows.length, ARABIC_PLURALS.reservationShort)} من أصل ${formatArabicCount(totalCount, ARABIC_PLURALS.reservationShort)} — اضغط «عرض المزيد» أو استخدم البحث والتصفية`
              : `إجمالي الحجوزات: ${formatArabicCount(totalCount, ARABIC_PLURALS.reservationShort)} مع البحث والتصفية حسب الحالة`}
          </p>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="relative max-w-md flex-1">
            <Search className="w-4 h-4 text-muted absolute right-3 top-2.5" />
            <input
              value={search}
              onChange={(event) => {
                const val = event.target.value;
                setSearch(val);
                syncUrlParams(val, statusFilter);
              }}
              placeholder="بحث برقم الحجز أو اسم العميل..."
              className="w-full h-9 pr-9 pl-3 bg-surface border border-border rounded-element text-xs"
            />
          </div>
          <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="تصفية حسب حالة الحجز">
            {statusTabs.map((tab) => (
              <button
                key={tab.key}
                type="button"
                aria-pressed={statusFilter === tab.key}
                onClick={() => {
                  setStatusFilter(tab.key);
                  syncUrlParams(search, tab.key);
                }}
                className={`h-8 rounded-lg border px-3 text-xs font-bold ${
                  statusFilter === tab.key
                    ? "border-brand bg-brand text-white"
                    : "border-border bg-surface text-muted hover:text-foreground"
                }`}
              >
                {tab.label} ({tab.count})
              </button>
            ))}
          </div>
        </div>

        <div className="bg-surface border border-border rounded-card overflow-hidden shadow-card">
          <div className="divide-y divide-border/70 md:hidden">
            {loading ? (
              <p className="p-8 text-center text-xs text-muted">جاري تحميل الحجوزات...</p>
            ) : filtered.length === 0 ? (
              <p className="p-8 text-center text-xs text-muted">لا توجد حجوزات مطابقة</p>
            ) : filtered.map((row) => (
              <Link
                key={row.id}
                href={`/reservations/${row.qr_token || row.id}`}
                className="block p-4 space-y-2.5 text-xs hover:bg-[#fafbfd] transition-colors"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-extrabold text-sm text-foreground">{row.reservation_number}</div>
                    <div className="text-[11px] text-muted mt-0.5">{formatDate(row.reservation_date)}</div>
                  </div>
                  <StatusBadge status={row.status} />
                </div>
                <div className="font-bold text-foreground truncate">{row.customer?.name_ar || "عميل"}</div>
                <div className="grid grid-cols-2 gap-2 rounded-lg bg-[#f8fafc] p-2.5">
                  <div>
                    <span className="block text-[10px] text-muted">الإجمالي</span>
                    <strong className="font-extrabold text-foreground">{formatCurrency(row.total_amount)}</strong>
                  </div>
                  <div>
                    <span className="block text-[10px] text-muted">المتبقي</span>
                    <strong className={`font-extrabold ${row.status === "CANCELLED" ? "text-muted" : "text-rose-600"}`}>
                      {formatCurrency(row.status === "CANCELLED" ? 0 : row.remaining_amount)}
                    </strong>
                  </div>
                </div>
                <div className="flex justify-end">
                  <span className="text-brand font-bold text-xs">عرض التفاصيل ←</span>
                </div>
              </Link>
            ))}
          </div>
          <div className="hidden md:block overflow-x-auto">
          <table className="w-full text-right text-xs">
            <thead className="bg-[#f8fafc] border-b text-muted">
              <tr>
                <th className="p-3.5">رقم الحجز</th>
                <th className="p-3.5">العميل</th>
                <th className="p-3.5">التاريخ</th>
                <th className="p-3.5">الحالة</th>
                <th className="p-3.5">الإجمالي</th>
                <th className="p-3.5">المتبقي</th>
                <th className="p-3.5">تفاصيل</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/70">
              {loading ? (
                <tr><td colSpan={7} className="p-8 text-center text-muted">جاري تحميل الحجوزات...</td></tr>
              ) : filtered.length === 0 ? (
                <tr><td colSpan={7} className="p-8 text-center text-muted">لا توجد حجوزات مطابقة</td></tr>
              ) : filtered.map((row) => (
                <tr key={row.id} className="hover:bg-[#fafbfd]">
                  <td className="p-3.5 font-bold">{row.reservation_number}</td>
                  <td className="p-3.5">{row.customer?.name_ar || "عميل"}</td>
                  <td className="p-3.5">{formatDate(row.reservation_date)}</td>
                  <td className="p-3.5"><StatusBadge status={row.status} /></td>
                  <td className="p-3.5">{formatCurrency(row.total_amount)}</td>
                  <td className="p-3.5">{formatCurrency(row.status === "CANCELLED" ? 0 : row.remaining_amount)}</td>
                  <td className="p-3.5">
                    <Link href={`/reservations/${row.qr_token || row.id}`} className="text-brand font-bold">عرض</Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          </div>
          {!loading && totalCount > rows.length && (
            <div className="border-t border-border bg-gray-50 p-3 text-center">
              <button
                type="button"
                onClick={() => setLimit((prev) => prev + 200)}
                className="rounded-lg border border-brand px-4 py-1.5 text-xs font-bold text-brand hover:bg-brand-soft"
              >
                عرض المزيد ({formatArabicCount(totalCount - rows.length, ARABIC_PLURALS.reservationShort)} متبقية)
              </button>
            </div>
          )}
        </div>
      </div>
    </AppShell>
  );
}

export default function ReservationsPage() {
  return (
    <Suspense fallback={<AppShell title="الحجوزات" breadcrumb="المبيعات والحجوزات"><p className="p-8 text-center text-xs text-muted">جاري تحميل الحجوزات...</p></AppShell>}>
      <ReservationsContent />
    </Suspense>
  );
}
