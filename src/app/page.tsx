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
import { ARABIC_PLURALS, formatArabicCount } from "@/lib/arabic";
import { aggregateDailyNetSales, toLocalDateString } from "@/lib/daily-sales";
import { createClient } from "@/lib/supabase/client";
import { useInstantQuery } from "@/lib/cache/use-instant-query";
import { useShell } from "@/components/layout/shell-context";
import { canAccessPath } from "@/lib/auth/permissions";
import { computeLowStockAlerts } from "@/lib/low-stock";

interface DashboardSnapshot {
  todaySalesTotal: number;
  todaySalesCount: number;
  activeReservationsCount: number;
  cashTotal: number;
  pendingTransfers: number;
  overLimitCustomers: number;
  recentInvoices: any[];
  lowStockProducts: any[];
  lowStockTotalCount: number;
}

export default function DashboardPage() {
  const { userAccess, accessLoaded, activeBranchId } = useShell();
  const canAccess = (href: string) =>
    Boolean(accessLoaded && userAccess && canAccessPath(userAccess.roleCode, userAccess.permissions, href));
  const { data, loading } = useInstantQuery<DashboardSnapshot>({
    key: `page:dashboard:${activeBranchId || "all"}`,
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
      lowStockTotalCount: 0,
    },
    fetcher: async () => {
      const supabase = createClient();
      const today = toLocalDateString();

      const [
        { data: invs },
        { data: todayInvs },
        { data: todayReturns },
        { data: res },
        { data: boxes },
        pendingRecsRes,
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
        supabase
          .from("sales_invoices")
          .select("invoice_date,status,total_amount")
          .eq("invoice_date", today)
          .eq("status", "APPROVED")
          .limit(500),
        supabase
          .from("sales_returns")
          .select("return_date,total_refund_amount,status,original_invoice:sales_invoices(invoice_date)")
          .eq("status", "APPROVED")
          .limit(500),
        supabase.from("reservations").select("id,warehouse_id,reservation_lines(product_id,base_quantity,fulfilled_base_qty)").in("status", ["RESERVED", "PARTIAL_DELIVERY"]),
        supabase.from("cashboxes").select("current_balance").eq("is_active", true),
        supabase.from("receipts").select("id", { count: "exact", head: true }).eq("verification_status", "PENDING_REVIEW"),
        supabase.from("customers").select("id,current_balance,credit_limit").is("parent_customer_id", null),
        supabase.from("products").select("id,name_ar,min_reorder_qty,unit:units(name_ar)").eq("is_active", true),
        supabase.from("stock_balances").select("warehouse_id,product_id,balance"),
        supabase.from("warehouses").select("id,branch_id,is_active,is_scrap_yard").eq("is_active", true),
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
      const lowStockAlerts = computeLowStockAlerts({
        products: prods || [],
        warehouses: activeWhs || [],
        balances: balances || [],
        reservations: res || [],
        branchId: activeBranchId,
      });

      return {
        todaySalesCount: todaySales.invoiceCount,
        todaySalesTotal: todaySales.netSalesTotal,
        recentInvoices: invs || [],
        activeReservationsCount: (res || []).length,
        cashTotal: (boxes || []).reduce((s: number, b: any) => s + Number(b.current_balance || 0), 0),
        pendingTransfers: pendingRecsRes.count ?? 0,
        overLimitCustomers: (custs || []).filter(
          (c: any) => Number(c.credit_limit || 0) > 0 && Number(c.current_balance || 0) > Number(c.credit_limit || 0)
        ).length,
        lowStockProducts: lowStockAlerts.slice(0, 6),
        lowStockTotalCount: lowStockAlerts.length,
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
    lowStockTotalCount,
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
            value={loading ? <span className="inline-block h-6 w-28 animate-pulse rounded bg-gray-200 align-middle" aria-label="جارٍ التحميل" /> : formatCurrency(todaySalesTotal)}
            subtitle={loading ? "جارٍ تحديث الإجمالي…" : `${formatArabicCount(todaySalesCount, ARABIC_PLURALS.invoice)} معتمدة اليوم`}
            icon={<TrendingUp className="w-5 h-5 text-status-green" />}
            href={canAccess("/sales") ? "/sales" : undefined}
          />
          <StatCard
            title="حجوزات العملاء النشطة"
            value={loading ? <span className="inline-block h-6 w-20 animate-pulse rounded bg-gray-200 align-middle" aria-label="جارٍ التحميل" /> : formatArabicCount(activeReservationsCount, ARABIC_PLURALS.reservationShort)}
            subtitle="غير مخصومة من المخزن الفعلي"
            icon={<BookmarkCheck className="w-5 h-5 text-blue-600" />}
            href={canAccess("/reservations") ? "/reservations" : undefined}
          />
          <StatCard
            title="إجمالي الخزينة والبنوك"
            value={loading ? <span className="inline-block h-6 w-28 animate-pulse rounded bg-gray-200 align-middle" aria-label="جارٍ التحميل" /> : formatCurrency(cashTotal)}
            subtitle="رصيد حي ومعتمد"
            icon={<Wallet className="w-5 h-5 text-brand" />}
            href={canAccess("/finance") ? "/finance" : undefined}
          />
          <StatCard
            title="تنبيهات تحتاج انتباهك"
            value={loading ? <span className="inline-block h-6 w-20 animate-pulse rounded bg-gray-200 align-middle" aria-label="جارٍ التحميل" /> : formatArabicCount(pendingTransfers + overLimitCustomers + lowStockTotalCount, ARABIC_PLURALS.alertShort)}
            subtitle={loading ? "جارٍ فحص التنبيهات…" : `${pendingTransfers} تحويل | ${overLimitCustomers} متجاوز | ${lowStockTotalCount} نواقص مخزون`}
            icon={<AlertTriangle className="w-5 h-5 text-status-amber" />}
            href={
              pendingTransfers > 0 && canAccess("/finance")
                ? "/finance"
                : lowStockTotalCount > 0 && canAccess("/inventory")
                ? "/inventory"
                : overLimitCustomers > 0 && canAccess("/customers")
                ? "/customers"
                : canAccess("/inventory")
                ? "/inventory"
                : undefined
            }
          />
        </div>

        {pendingTransfers > 0 && (
          <Link
            href="/finance"
            className="p-3.5 bg-amber-50 hover:bg-amber-100/80 border border-amber-200 rounded-card flex items-center justify-between gap-3 text-xs transition-colors"
          >
            <div className="flex items-center gap-2 font-bold text-amber-900">
              <Clock className="w-4 h-4 text-amber-600" />
              <span>يوجد {pendingTransfers} إيصال تحويل مصور بانتظار المراجعة والاعتماد من الخزينة</span>
            </div>
            <span className={buttonVariants({ size: "sm", variant: "default" })}>
              مراجعة الآن
            </span>
          </Link>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="lg:col-span-2 bg-surface border border-border rounded-card p-5 shadow-card">
            <div className="flex items-center justify-between mb-4 pb-3 border-b border-border">
              <div>
                <h2 className="text-sm font-extrabold">أحدث الفواتير المسجلة</h2>
              </div>
              <Link href="/sales" className={buttonVariants({ variant: "ghost", size: "sm", className: "text-brand text-xs" })}>
                <span>عرض الكل</span>
                <ArrowUpRight className="w-3.5 h-3.5 mr-1" />
              </Link>
            </div>
            <div className="divide-y divide-border/70 sm:hidden">
              {loading ? (
                <p className="py-6 text-center text-xs text-muted">جاري تحميل أحدث الفواتير...</p>
              ) : recentInvoices.length === 0 ? (
                <p className="py-6 text-center text-xs text-muted">لا توجد فواتير مسجلة بعد — ابدأ بإصدار أول فاتورة!</p>
              ) : recentInvoices.map((inv) => (
                <Link
                  key={inv.id}
                  href={`/sales/${inv.id}`}
                  prefetch={false}
                  className="py-3 flex items-center justify-between gap-2 text-xs hover:bg-orange-50/40 transition-colors"
                >
                  <div className="min-w-0">
                    <div className="font-extrabold text-brand">{inv.invoice_number}</div>
                    <div className="font-bold text-foreground truncate">{inv.customer?.name_ar || "عميل نقدي"}</div>
                    <div className="text-[11px] text-muted">{formatDate(inv.invoice_date)}</div>
                  </div>
                  <div className="text-left shrink-0 space-y-1">
                    <div className="font-black text-foreground">{formatCurrency(Number(inv.total_amount))}</div>
                    <StatusBadge variant={inv.status === "APPROVED" ? "green" : inv.status === "CANCELLED" ? "red" : "amber"}>
                      {inv.status === "APPROVED" ? "معتمدة" : inv.status === "COMPLETED" ? "مكتملة" : inv.status === "DRAFT" ? "مسودة" : inv.status === "CANCELLED" ? "ملغاة" : "غير معروفة"}
                    </StatusBadge>
                  </div>
                </Link>
              ))}
            </div>
            <div className="hidden sm:block overflow-x-auto">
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
                    <tr key={inv.id} className="hover:bg-orange-50/40 transition-colors cursor-pointer">
                      <td className="py-2.5 font-extrabold text-brand">
                        <Link href={`/sales/${inv.id}`} prefetch={false} className="block hover:underline">{inv.invoice_number}</Link>
                      </td>
                      <td className="py-2.5 font-bold">
                        <Link href={`/sales/${inv.id}`} prefetch={false} className="block">{inv.customer?.name_ar || "عميل نقدي"}</Link>
                      </td>
                      <td className="py-2.5 text-muted">
                        <Link href={`/sales/${inv.id}`} prefetch={false} className="block">{formatDate(inv.invoice_date)}</Link>
                      </td>
                      <td className="py-2.5 font-black">
                        <Link href={`/sales/${inv.id}`} prefetch={false} className="block">{formatCurrency(Number(inv.total_amount))}</Link>
                      </td>
                      <td className="py-2.5">
                        <Link href={`/sales/${inv.id}`} prefetch={false} className="inline-block">
                          <StatusBadge variant={inv.status === "APPROVED" ? "green" : inv.status === "CANCELLED" ? "red" : "amber"}>
                            {inv.status === "APPROVED" ? "معتمدة" : inv.status === "COMPLETED" ? "مكتملة" : inv.status === "DRAFT" ? "مسودة" : inv.status === "CANCELLED" ? "ملغاة" : "غير معروفة"}
                          </StatusBadge>
                        </Link>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="bg-surface border border-border rounded-card p-5 shadow-card space-y-3">
            <div className="flex items-center justify-between border-b pb-2">
              <h2 className="text-sm font-extrabold">نواقص حد الطلب بالمخازن</h2>
              {canAccess("/inventory") && (
                <Link href="/inventory" className="text-[11px] font-bold text-brand hover:underline flex items-center gap-0.5">
                  <span>عرض المخزون</span>
                  <ArrowUpRight className="w-3 h-3" />
                </Link>
              )}
            </div>
            {loading ? (
              <p className="text-xs text-muted">جاري فحص أرصدة المخزون...</p>
            ) : lowStockProducts.length === 0 ? (
              <Link href="/inventory" className="block p-3 bg-emerald-50/70 border border-emerald-200 rounded-lg text-xs text-emerald-700 font-bold hover:bg-emerald-50 transition-colors">
                كل الأصناف فوق الحد الأدنى أو بانتظار التوريد.
              </Link>
            ) : lowStockProducts.map((p) => (
              <Link
                key={p.id}
                href="/inventory"
                className="p-2.5 bg-amber-50/70 hover:bg-amber-100/80 border border-amber-200 rounded-lg flex justify-between items-center gap-2 text-xs transition-colors"
              >
                <span className="font-bold truncate">{p.name_ar}</span>
                <span className="font-black text-rose-600 shrink-0">{p.qty} {p.unit?.name_ar}</span>
              </Link>
            ))}
          </div>
        </div>
      </div>
    </AppShell>
  );
}
