"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import {
  TrendingUp,
  ShoppingCart,
  Wallet,
  AlertTriangle,
  PlusCircle,
  FileSpreadsheet,
  ArrowUpRight,
  ShieldCheck,
  BookmarkCheck,
  Clock,
  Calendar,
} from "lucide-react";
import { AppShell } from "@/components/layout/app-shell";
import { StatCard } from "@/components/ui/stat-card";
import { Button } from "@/components/ui/button";
import { StatusBadge } from "@/components/ui/status-badge";
import { formatCurrency, formatDate } from "@/lib/utils";
import { createClient } from "@/lib/supabase/client";

export default function DashboardPage() {
  const [loading, setLoading] = useState(true);
  const [todaySalesTotal, setTodaySalesTotal] = useState(0);
  const [todaySalesCount, setTodaySalesCount] = useState(0);
  const [activeReservationsCount, setActiveReservationsCount] = useState(0);
  const [cashTotal, setCashTotal] = useState(0);
  const [pendingTransfers, setPendingTransfers] = useState(0);
  const [overLimitCustomers, setOverLimitCustomers] = useState(0);
  const [recentInvoices, setRecentInvoices] = useState<any[]>([]);
  const [lowStockProducts, setLowStockProducts] = useState<any[]>([]);

  useEffect(() => {
    const loadDashboard = async () => {
      setLoading(true);
      const supabase = createClient();
      const today = new Date().toISOString().slice(0, 10);

      const [
        { data: invs },
        { data: res },
        { data: boxes },
        { data: pendingRecs },
        { data: custs },
        { data: prods },
        { data: movs },
      ] = await Promise.all([
        supabase
          .from("sales_invoices")
          .select("id,invoice_number,invoice_date,total_amount,status,customer:customers!sales_invoices_customer_id_fkey(name_ar)")
          .order("created_at", { ascending: false })
          .limit(8),
        supabase.from("reservations").select("id").in("status", ["RESERVED", "PARTIAL_DELIVERY"]),
        supabase.from("cashboxes").select("current_balance").eq("is_active", true),
        supabase.from("receipts").select("id").eq("verification_status", "PENDING_REVIEW"),
        supabase.from("customers").select("id,current_balance,credit_limit").is("parent_customer_id", null),
        supabase.from("products").select("id,name_ar,min_reorder_qty,unit:units(name_ar)").eq("is_active", true),
        supabase.from("stock_movements").select("product_id,quantity"),
      ]);

      const todayInvs = (invs || []).filter((i: any) => i.invoice_date === today && i.status !== "CANCELLED");
      setTodaySalesCount(todayInvs.length);
      setTodaySalesTotal(todayInvs.reduce((s: number, i: any) => s + Number(i.total_amount || 0), 0));
      setRecentInvoices(invs || []);

      setActiveReservationsCount((res || []).length);
      setCashTotal((boxes || []).reduce((s: number, b: any) => s + Number(b.current_balance || 0), 0));
      setPendingTransfers((pendingRecs || []).length);
      setOverLimitCustomers(
        (custs || []).filter((c: any) => Number(c.credit_limit || 0) > 0 && Number(c.current_balance || 0) > Number(c.credit_limit || 0)).length
      );

      const stockByProd = new Map<string, number>();
      (movs || []).forEach((m: any) => {
        stockByProd.set(m.product_id, (stockByProd.get(m.product_id) || 0) + Number(m.quantity || 0));
      });
      setLowStockProducts(
        (prods || [])
          .map((p: any) => ({ ...p, qty: stockByProd.get(p.id) || 0 }))
          .filter((p: any) => p.qty <= Number(p.min_reorder_qty || 0))
          .slice(0, 6)
      );

      setLoading(false);
    };

    void loadDashboard();
  }, []);

  return (
    <AppShell title="لوحة التحكم الرئيسية" breadcrumb="الرئيسية">
      <div className="space-y-6">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <h1 className="text-xl md:text-2xl font-extrabold text-foreground tracking-tight">
              أهلاً بك في منظومة شركة شديد 👋
            </h1>
            <p className="text-muted text-xs mt-1">
              متابعة فورية من قاعدة البيانات الحية لحركة المبيعات، الحجوزات، المخازن، والخزائن
            </p>
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            <Link href="/sales/new">
              <Button variant="default">
                <PlusCircle className="w-4 h-4" />
                <span>فاتورة بيع أو حجز جديد</span>
              </Button>
            </Link>
            <Link href="/reports">
              <Button variant="dark">
                <Calendar className="w-4 h-4" />
                <span>التقارير والجرد والتقويم</span>
              </Button>
            </Link>
            <Link href="/purchases/new">
              <Button variant="secondary">
                <ShoppingCart className="w-4 h-4" />
                <span>استلام مشتريات</span>
              </Button>
            </Link>
            <Link href="/excel">
              <Button variant="soft">
                <FileSpreadsheet className="w-4 h-4" />
                <span>مركز Excel</span>
              </Button>
            </Link>
          </div>
        </div>

        {/* Live KPIs */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <StatCard
            title="مبيعات اليوم المسجلة"
            value={loading ? "..." : formatCurrency(todaySalesTotal)}
            subtitle={`${todaySalesCount} فاتورة اليوم`}
            icon={<TrendingUp className="w-5 h-5 text-status-green" />}
          />
          <StatCard
            title="حجوزات العملاء النشطة"
            value={loading ? "..." : `${activeReservationsCount} حجز`}
            subtitle="غير مخصومة من المخزن الفعلي"
            icon={<BookmarkCheck className="w-5 h-5 text-blue-600" />}
          />
          <StatCard
            title="إجمالي الخزينة والبنوك"
            value={loading ? "..." : formatCurrency(cashTotal)}
            subtitle="رصيد حي ومعتمد"
            icon={<Wallet className="w-5 h-5 text-brand" />}
          />
          <StatCard
            title="تنبيهات تحتاج انتباهك"
            value={loading ? "..." : `${pendingTransfers + overLimitCustomers} تنبيه`}
            subtitle={`${pendingTransfers} تحويل للمراجعة | ${overLimitCustomers} عميل متجاوز`}
            icon={<AlertTriangle className="w-5 h-5 text-status-amber" />}
          />
        </div>

        {pendingTransfers > 0 && (
          <div className="p-3.5 bg-amber-50 border border-amber-200 rounded-card flex items-center justify-between gap-3 text-xs">
            <div className="flex items-center gap-2 font-bold text-amber-900">
              <Clock className="w-4 h-4 text-amber-600" />
              <span>يوجد {pendingTransfers} إيصال تحويل مصور بانتظار المراجعة والاعتماد من الخزينة</span>
            </div>
            <Link href="/finance">
              <Button size="sm" variant="default">مراجعة الآن</Button>
            </Link>
          </div>
        )}

        <div className="p-3.5 bg-brand-soft border border-[#ffe2ce] rounded-card flex items-start gap-3">
          <ShieldCheck className="w-5 h-5 text-brand flex-shrink-0 mt-0.5" />
          <div className="text-xs text-[#8c400d] leading-relaxed">
            <strong className="font-extrabold text-[#743409] block mb-0.5">نظام الضوابط المحاسبية المفعّل:</strong>
            المنتجات المحجوزة تظهر منفصلة ولا تخصم من المخزن إلا عند إصدار فاتورة بيع، وأي تعديل على الفواتير يحفظ نسخة قبل وبعد التعديل في سجل المراقبة تلقائياً.
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="lg:col-span-2 bg-surface border border-border rounded-card p-5 shadow-card">
            <div className="flex items-center justify-between mb-4 pb-3 border-b border-border">
              <div>
                <h2 className="text-sm font-extrabold">أحدث الفواتير المسجلة على Supabase</h2>
              </div>
              <Link href="/sales">
                <Button variant="ghost" size="sm" className="text-brand text-xs">
                  <span>عرض الكل</span>
                  <ArrowUpRight className="w-3.5 h-3.5 mr-1" />
                </Button>
              </Link>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-right text-xs">
                <thead>
                  <tr className="text-muted border-b">
                    <th className="py-2 font-bold">الرقم</th>
                    <th className="py-2 font-bold">العميل</th>
                    <th className="py-2 font-bold">التاريخ</th>
                    <th className="py-2 font-bold">القيمة</th>
                    <th className="py-2 font-bold">الحالة</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {recentInvoices.length === 0 ? (
                    <tr><td colSpan={5} className="py-6 text-center text-muted">لا توجد فواتير مسجلة بعد — ابدأ بإصدار أول فاتورة!</td></tr>
                  ) : recentInvoices.map((inv) => (
                    <tr key={inv.id} className="hover:bg-gray-50">
                      <td className="py-2.5 font-extrabold text-brand">
                        <Link href={`/sales/${inv.id}`}>{inv.invoice_number}</Link>
                      </td>
                      <td className="py-2.5 font-bold">{inv.customer?.name_ar || "عميل نقدي"}</td>
                      <td className="py-2.5 text-muted">{formatDate(inv.invoice_date)}</td>
                      <td className="py-2.5 font-black">{formatCurrency(Number(inv.total_amount))}</td>
                      <td className="py-2.5">
                        <StatusBadge variant={inv.status === "APPROVED" ? "green" : inv.status === "CANCELLED" ? "red" : "amber"}>
                          {inv.status}
                        </StatusBadge>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="bg-surface border border-border rounded-card p-5 shadow-card space-y-3">
            <h2 className="text-sm font-extrabold border-b pb-2">نواقص حد الطلب بالمخازن</h2>
            {lowStockProducts.length === 0 ? (
              <p className="text-xs text-emerald-700 font-bold">كل الأصناف فوق الحد الأدنى أو بانتظار التوريد.</p>
            ) : lowStockProducts.map((p) => (
              <div key={p.id} className="p-2.5 bg-amber-50/70 border border-amber-200 rounded-lg flex justify-between text-xs">
                <span className="font-bold">{p.name_ar}</span>
                <span className="font-black text-rose-600">{p.qty} {p.unit?.name_ar}</span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </AppShell>
  );
}
