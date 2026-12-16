"use client";

import React from "react";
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
import { buttonVariants } from "@/components/ui/button";
import { StatusBadge } from "@/components/ui/status-badge";
import { formatCurrency, formatDate } from "@/lib/utils";
import { aggregateDailyNetSales, toLocalDateString } from "@/lib/daily-sales";
import { createClient } from "@/lib/supabase/client";
import { useInstantQuery } from "@/lib/cache/use-instant-query";
import { useShell } from "@/components/layout/shell-context";
import { canAccessPath } from "@/lib/auth/permissions";

interface DashboardSnapshot {
  todaySalesTotal: number;
  todaySalesCount: number;
  activeReservationsCount: number;
  cashTotal: number;
  pendingTransfers: number;
  overLimitCustomers: number;
  recentInvoices: any[];
  lowStockProducts: any[];
}

export default function DashboardPage() {
  const { userAccess, accessLoaded } = useShell();
  const canAccess = (href: string) =>
    Boolean(accessLoaded && userAccess && canAccessPath(userAccess.roleCode, userAccess.permissions, href));
  const { data, loading } = useInstantQuery<DashboardSnapshot>({
    key: "page:dashboard",
    tables: ["sales_invoices", "sales_returns", "reservations", "cashboxes", "receipts", "customers", "products", "stock_balances"],
    initialData: {
      todaySalesTotal: 0,
      todaySalesCount: 0,
      activeReservationsCount: 0,
      cashTotal: 0,
      pendingTransfers: 0,
      overLimitCustomers: 0,
      recentInvoices: [],
      lowStockProducts: [],
    },
    fetcher: async () => {
      const supabase = createClient();
      const today = toLocalDateString();
      const pageSize = 500;

      const loadTodayInvoices = async () => {
        const rows: any[] = [];
        for (let offset = 0; ; offset += pageSize) {
          const { data, error } = await supabase
            .from("sales_invoices")
            .select("invoice_date,status,total_amount")
            .eq("invoice_date", today)
            .eq("status", "APPROVED")
            .range(offset, offset + pageSize - 1);
          if (error) return { data: null, error };
          rows.push(...(data || []));
          if ((data || []).length < pageSize) return { data: rows, error: null };
        }
      };

      const loadSalesReturns = async () => {
        const rows: any[] = [];
        for (let offset = 0; ; offset += pageSize) {
          const { data, error } = await supabase
            .from("sales_returns")
            .select("return_date,total_refund_amount,status,original_invoice:sales_invoices(invoice_date)")
            .range(offset, offset + pageSize - 1);
          if (error) return { data: null, error };
          rows.push(...(data || []));
          if ((data || []).length < pageSize) return { data: rows, error: null };
        }
      };

      const [
        { data: invs },
        { data: todayInvs },
        { data: todayReturns },
        { data: res },
        { data: boxes },
        { data: pendingRecs },
        { data: custs },
        { data: prods },
        { data: balances },
        { data: activeWhs },
      ] = await Promise.all([
        supabase
          .from("sales_invoices")
          .select("id,invoice_number,invoice_date,total_amount,status,customer:customers!sales_invoices_customer_id_fkey(name_ar)")
          .order("created_at", { ascending: false })
          .limit(8),
        loadTodayInvoices(),
        loadSalesReturns(),
        supabase.from("reservations").select("id,reservation_lines(product_id,base_quantity,fulfilled_base_qty)").in("status", ["RESERVED", "PARTIAL_DELIVERY"]),
        supabase.from("cashboxes").select("current_balance").eq("is_active", true),
        supabase.from("receipts").select("id").eq("verification_status", "PENDING_REVIEW"),
        supabase.from("customers").select("id,current_balance,credit_limit").is("parent_customer_id", null),
        supabase.from("products").select("id,name_ar,min_reorder_qty,unit:units(name_ar)").eq("is_active", true),
        supabase.from("stock_balances").select("warehouse_id,product_id,balance"),
        supabase.from("warehouses").select("id,is_scrap_yard").eq("is_active", true),
      ]);

      const mappedTodayReturns = (todayReturns || []).map((salesReturn: any) => ({
        return_date: salesReturn.return_date,
        original_invoice_date: Array.isArray(salesReturn.original_invoice)
          ? salesReturn.original_invoice[0]?.invoice_date
          : salesReturn.original_invoice?.invoice_date,
        total_refund_amount: salesReturn.total_refund_amount,
        status: salesReturn.status,
      }));
      const todaySales = aggregateDailyNetSales(todayInvs || [], mappedTodayReturns).get(today) || {
        invoiceCount: 0,
        grossSalesTotal: 0,
        returnsTotal: 0,
        netSalesTotal: 0,
      };
      const nonScrapWhIds = new Set((activeWhs || []).filter((w: any) => !w.is_scrap_yard).map((w: any) => w.id));
      const stockByProd = new Map<string, number>();
      (balances || []).forEach((b: any) => {
        if (!nonScrapWhIds.has(b.warehouse_id)) return;
        stockByProd.set(b.product_id, (stockByProd.get(b.product_id) || 0) + Number(b.balance || 0));
      });
      const reservedByProd = new Map<string, number>();
      (res || []).forEach((r: any) => {
        (r.reservation_lines || []).forEach((rl: any) => {
          const rem = Math.max(0, Number(rl.base_quantity || 0) - Number(rl.fulfilled_base_qty || 0));
          reservedByProd.set(rl.product_id, (reservedByProd.get(rl.product_id) || 0) + rem);
        });
      });

      return {
        todaySalesCount: todaySales.invoiceCount,
        todaySalesTotal: todaySales.netSalesTotal,
        recentInvoices: invs || [],
        activeReservationsCount: (res || []).length,
        cashTotal: (boxes || []).reduce((s: number, b: any) => s + Number(b.current_balance || 0), 0),
        pendingTransfers: (pendingRecs || []).length,
        overLimitCustomers: (custs || []).filter(
          (c: any) => Number(c.credit_limit || 0) > 0 && Number(c.current_balance || 0) > Number(c.credit_limit || 0)
        ).length,
        lowStockProducts: (prods || [])
          .map((p: any) => ({
            ...p,
            qty: Number(((stockByProd.get(p.id) || 0) - (reservedByProd.get(p.id) || 0)).toFixed(3)),
          }))
          .filter((p: any) => Number(p.min_reorder_qty || 0) > 0 && p.qty <= Number(p.min_reorder_qty || 0))
          .slice(0, 6),
      };
    },
  });

  const {
    todaySalesTotal,
    todaySalesCount,
    activeReservationsCount,
    cashTotal,
    pendingTransfers,
    overLimitCustomers,
    recentInvoices,
    lowStockProducts,
  } = data;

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
            {canAccess("/sales/new") && (
              <Link href="/sales/new" className={buttonVariants({ variant: "default" })}>
                <PlusCircle className="w-4 h-4" />
                <span>فاتورة بيع أو حجز جديد</span>
              </Link>
            )}
            {canAccess("/reports") && (
              <Link href="/reports" className={buttonVariants({ variant: "dark" })}>
                <Calendar className="w-4 h-4" />
                <span>التقارير والجرد والتقويم</span>
              </Link>
            )}
            {canAccess("/purchases/new") && (
              <Link href="/purchases/new" className={buttonVariants({ variant: "secondary" })}>
                <ShoppingCart className="w-4 h-4" />
                <span>استلام مشتريات</span>
              </Link>
            )}
            {canAccess("/excel") && (
              <Link href="/excel" className={buttonVariants({ variant: "soft" })}>
                <FileSpreadsheet className="w-4 h-4" />
                <span>مركز Excel</span>
              </Link>
            )}
          </div>
        </div>

        {/* Live KPIs */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <StatCard
            title="صافي مبيعات اليوم بعد المرتجعات"
            value={loading ? "..." : formatCurrency(todaySalesTotal)}
            subtitle={`${todaySalesCount} فاتورة معتمدة اليوم`}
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
            value={loading ? "..." : `${pendingTransfers + overLimitCustomers + lowStockProducts.length} تنبيه`}
            subtitle={`${pendingTransfers} تحويل | ${overLimitCustomers} متجاوز | ${lowStockProducts.length} نواقص مخزون`}
            icon={<AlertTriangle className="w-5 h-5 text-status-amber" />}
          />
        </div>

        {pendingTransfers > 0 && (
          <div className="p-3.5 bg-amber-50 border border-amber-200 rounded-card flex items-center justify-between gap-3 text-xs">
            <div className="flex items-center gap-2 font-bold text-amber-900">
              <Clock className="w-4 h-4 text-amber-600" />
              <span>يوجد {pendingTransfers} إيصال تحويل مصور بانتظار المراجعة والاعتماد من الخزينة</span>
            </div>
            <Link href="/finance" className={buttonVariants({ size: "sm", variant: "default" })}>
              مراجعة الآن
            </Link>
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="lg:col-span-2 bg-surface border border-border rounded-card p-5 shadow-card">
            <div className="flex items-center justify-between mb-4 pb-3 border-b border-border">
              <div>
                <h2 className="text-sm font-extrabold">أحدث الفواتير المسجلة على Supabase</h2>
              </div>
              <Link href="/sales" className={buttonVariants({ variant: "ghost", size: "sm", className: "text-brand text-xs" })}>
                <span>عرض الكل</span>
                <ArrowUpRight className="w-3.5 h-3.5 mr-1" />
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
                  {loading ? (
                    <tr><td colSpan={5} className="py-6 text-center text-muted">جاري تحميل أحدث الفواتير...</td></tr>
                  ) : recentInvoices.length === 0 ? (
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
                          {inv.status === "APPROVED" ? "معتمدة" : inv.status === "COMPLETED" ? "مكتملة" : inv.status === "DRAFT" ? "مسودة" : inv.status === "CANCELLED" ? "ملغاة" : "غير معروفة"}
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
            {loading ? (
              <p className="text-xs text-muted">جاري فحص أرصدة المخزون...</p>
            ) : lowStockProducts.length === 0 ? (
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
