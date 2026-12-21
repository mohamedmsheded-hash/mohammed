"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { BookmarkCheck, Search } from "lucide-react";
import { AppShell } from "@/components/layout/app-shell";
import { StatusBadge } from "@/components/ui/status-badge";
import { createClient } from "@/lib/supabase/client";
import { formatCurrency, formatDate } from "@/lib/utils";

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

export default function ReservationsPage() {
  const [rows, setRows] = useState<ReservationRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");

  useEffect(() => {
    void (async () => {
      const supabase = createClient();
      const { data } = await supabase
        .from("reservations")
        .select("id,reservation_number,qr_token,reservation_date,status,total_amount,remaining_amount,customer:customers!reservations_customer_id_fkey(name_ar)")
        .order("created_at", { ascending: false })
        .limit(200);
      setRows((data || []).map((row: any) => ({
        ...row,
        customer: Array.isArray(row.customer) ? row.customer[0] || null : row.customer || null,
      })) as ReservationRow[]);
      setLoading(false);
    })();
  }, []);

  const filtered = rows.filter((row) => {
    const query = search.trim().toLowerCase();
    return !query || row.reservation_number.toLowerCase().includes(query) || row.customer?.name_ar?.toLowerCase().includes(query);
  });

  return (
    <AppShell title="الحجوزات" breadcrumb="المبيعات والحجوزات">
      <div className="space-y-6">
        <div>
          <h1 className="text-xl md:text-2xl font-extrabold flex items-center gap-2">
            <BookmarkCheck className="w-6 h-6 text-brand" />
            الحجوزات المحجوزة
          </h1>
          <p className="text-xs text-muted mt-1">أحدث 200 حجز مع البحث والفتح السريع لتفاصيل كل حجز</p>
        </div>

        <div className="relative max-w-md">
          <Search className="w-4 h-4 text-muted absolute right-3 top-2.5" />
          <input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="بحث برقم الحجز أو اسم العميل..."
            className="w-full h-9 pr-9 pl-3 bg-surface border border-border rounded-element text-xs"
          />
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
        </div>
      </div>
    </AppShell>
  );
}
