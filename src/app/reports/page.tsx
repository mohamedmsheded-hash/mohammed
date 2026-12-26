"use client";

import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import * as XLSX from "xlsx";
import {
  BarChart3,
  Calendar as CalendarIcon,
  Printer,
  ChevronRight,
  ChevronLeft,
  Boxes,
  Users,
  Save,
  Receipt,
  UserCheck,
} from "lucide-react";
import { AppShell } from "@/components/layout/app-shell";
import { Button } from "@/components/ui/button";
import { formatCurrency } from "@/lib/utils";
import {
  normalizeCompanyName,
  translateExpenseCategory,
  translatePaymentMethod,
} from "@/lib/arabic";
import { calculatePeriodClosing, isExcludedPeriodMovement } from "@/lib/report-period";
import { aggregateDailyNetSales, toLocalDateString as toYmd } from "@/lib/daily-sales";
import { splitCustomerBalance } from "@/lib/customer-statement";
import { kgToTons, resolveEffectiveBagWeightKg } from "@/lib/weight-conversion";
import { createClient } from "@/lib/supabase/client";
import { useRealtimeRefresh } from "@/lib/supabase/realtime";
import { saveInventorySnapshotAction } from "@/server/actions/reports";
import { ReportDocument } from "@/components/reports/report-document";
import {
  reportDocumentSchema,
  reportFileName,
  reportTitle,
  zeroReportRowCount,
  type ReportDocumentData,
  type ReportSection,
  type ReportType,
} from "@/lib/reports";

type AuditPeriodType = "DAILY" | "WEEKLY" | "MONTHLY" | "YEARLY" | "CUSTOM";
type ReportsTab = "CALENDAR" | "AUDIT" | "DEBT_AGING" | "EXPENSES" | "EMPLOYEES";

const ARABIC_DAYS = ["السبت", "الأحد", "الإثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة"];
const ARABIC_MONTHS = [
  "يناير", "فبراير", "مارس", "أبريل", "مايو", "يونيو",
  "يوليو", "أغسطس", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر",
];

const VALID_TABS: ReportsTab[] = ["CALENDAR", "AUDIT", "DEBT_AGING", "EXPENSES", "EMPLOYEES"];
const VALID_PERIODS: AuditPeriodType[] = ["DAILY", "WEEKLY", "MONTHLY", "YEARLY", "CUSTOM"];

function ReportsAndInventoryAuditContent() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const initialTabParam = searchParams.get("tab") as ReportsTab | null;
  const initialPeriodParam = searchParams.get("period") as AuditPeriodType | null;
  const initialTab: ReportsTab = initialTabParam && VALID_TABS.includes(initialTabParam) ? initialTabParam : "CALENDAR";
  const initialPeriod: AuditPeriodType = initialPeriodParam && VALID_PERIODS.includes(initialPeriodParam)
    ? initialPeriodParam
    : initialTab === "EXPENSES"
    ? "MONTHLY"
    : "DAILY";

  const [activeTab, setActiveTab] = useState<ReportsTab>(initialTab);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loadedDataKey, setLoadedDataKey] = useState<string | null>(null);
  const [showZeroRows, setShowZeroRows] = useState(false);
  const [reportAction, setReportAction] = useState<"print" | "pdf" | null>(null);
  const [reportActionError, setReportActionError] = useState<string | null>(null);
  const loadSequence = useRef(0);

  // Raw live Supabase datasets
  const [org, setOrg] = useState<any>(null);
  const [products, setProducts] = useState<any[]>([]);
  const [invoices, setInvoices] = useState<any[]>([]);
  const [salesReturns, setSalesReturns] = useState<any[]>([]);
  const [salesReturnLines, setSalesReturnLines] = useState<any[]>([]);
  const [purchases, setPurchases] = useState<any[]>([]);
  const [reservations, setReservations] = useState<any[]>([]);
  const [receipts, setReceipts] = useState<any[]>([]);
  const [expenses, setExpenses] = useState<any[]>([]);
  const [stockMovements, setStockMovements] = useState<any[]>([]);
  const [stockBalances, setStockBalances] = useState<any[]>([]);
  const [warehouses, setWarehouses] = useState<any[]>([]);
  const [customers, setCustomers] = useState<any[]>([]);
  const [suppliers, setSuppliers] = useState<any[]>([]);
  const [supplierTxs, setSupplierTxs] = useState<any[]>([]);
  const [supplierPayments, setSupplierPayments] = useState<any[]>([]);
  const [brands, setBrands] = useState<any[]>([]);
  const [productSizes, setProductSizes] = useState<any[]>([]);
  const [employees, setEmployees] = useState<any[]>([]);
  const [employeeLedger, setEmployeeLedger] = useState<any[]>([]);
  const [contractors, setContractors] = useState<any[]>([]);
  const [contractorLedger, setContractorLedger] = useState<any[]>([]);
  const [snapshots, setSnapshots] = useState<any[]>([]);

  // Calendar State
  const today = useMemo(() => new Date(), []);
  const [calYear, setCalYear] = useState(today.getFullYear());
  const [calMonth, setCalMonth] = useState(today.getMonth()); // 0-11
  const [selectedDate, setSelectedDate] = useState(toYmd(today));
  const [dayTypeFilter, setDayTypeFilter] = useState<"ALL" | "SALES" | "PURCHASES" | "FINANCE" | "RESERVATIONS">("ALL");

  // Period Audit State
  const [periodType, setPeriodType] = useState<AuditPeriodType>(initialPeriod);
  const [selectedMonth, setSelectedMonth] = useState(() => searchParams.get("month") || toYmd(today).slice(0, 7));
  const [customStart, setCustomStart] = useState(() => searchParams.get("start") || toYmd(today));
  const [customEnd, setCustomEnd] = useState(() => searchParams.get("end") || toYmd(today));
  const [selectedAuditWarehouseId, setSelectedAuditWarehouseId] = useState(() => searchParams.get("warehouse") || "");
  const [pdfIncludePrices, setPdfIncludePrices] = useState(true);
  const [pdfIncludeSignatures, setPdfIncludeSignatures] = useState(true);
  const [savingSnap, setSavingSnap] = useState(false);

  const syncReportUrl = useCallback((next: {
    tab?: ReportsTab;
    period?: AuditPeriodType;
    month?: string;
    start?: string;
    end?: string;
    warehouse?: string;
  }) => {
    const tab = next.tab ?? activeTab;
    const period = next.period ?? periodType;
    const month = next.month ?? selectedMonth;
    const start = next.start ?? customStart;
    const end = next.end ?? customEnd;
    const warehouse = next.warehouse ?? selectedAuditWarehouseId;
    const params = new URLSearchParams();
    if (tab !== "CALENDAR") params.set("tab", tab);
    if (tab === "AUDIT" || tab === "EXPENSES" || tab === "EMPLOYEES") {
      params.set("period", period);
      if (period === "MONTHLY") params.set("month", month);
      if (period === "CUSTOM") {
        params.set("start", start);
        params.set("end", end);
      }
      if (tab === "AUDIT" && warehouse) params.set("warehouse", warehouse);
    }
    const qs = params.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  }, [activeTab, customEnd, customStart, pathname, periodType, router, selectedAuditWarehouseId, selectedMonth]);

  const switchTab = (nextTab: ReportsTab) => {
    const nextPeriod: AuditPeriodType = nextTab === "EXPENSES" && activeTab !== "EXPENSES" ? "MONTHLY" : periodType;
    setActiveTab(nextTab);
    if (nextPeriod !== periodType) setPeriodType(nextPeriod);
    syncReportUrl({ tab: nextTab, period: nextPeriod });
  };

  const reportDataKey = [activeTab, periodType, selectedMonth, customStart, customEnd, calYear, calMonth].join("|");

  const loadAllData = useCallback(async () => {
    const requestId = ++loadSequence.current;
    const requestKey = reportDataKey;
    setLoading(true);
    setLoadError(null);
    setLoadedDataKey(null);
    let timeoutId: number | undefined;
    try {
    const supabase = createClient();
    const timeoutPromise = new Promise<never>((_, reject) => {
      timeoutId = window.setTimeout(
        () => reject(new Error("انتهت مهلة تحميل بيانات التقرير (15 ثانية). تحقق من الاتصال واضغط إعادة المحاولة.")),
        15000
      );
    });
    const monthStart = toYmd(new Date(calYear, calMonth, 1));
    const monthEnd = toYmd(new Date(calYear, calMonth + 1, 0));

    const now = new Date();
    const todayStr = toYmd(now);
    let auditFrom = customStart;
    let auditTo = customEnd;
    if (periodType === "DAILY") {
      auditFrom = todayStr;
      auditTo = todayStr;
    } else if (periodType === "WEEKLY") {
      const weekStart = new Date(now);
      weekStart.setDate(now.getDate() - 6);
      auditFrom = toYmd(weekStart);
      auditTo = todayStr;
    } else if (periodType === "MONTHLY") {
      const [yy, mm] = selectedMonth.split("-").map(Number);
      const safeY = yy || now.getFullYear();
      const safeM = mm || now.getMonth() + 1;
      const lastDay = new Date(safeY, safeM, 0).getDate();
      auditFrom = `${safeY}-${String(safeM).padStart(2, "0")}-01`;
      auditTo = `${safeY}-${String(safeM).padStart(2, "0")}-${String(lastDay).padStart(2, "0")}`;
    } else if (periodType === "YEARLY") {
      auditFrom = `${now.getFullYear()}-01-01`;
      auditTo = `${now.getFullYear()}-12-31`;
    }

    const rangeFrom = activeTab === "CALENDAR" ? monthStart : auditFrom;
    const rangeTo = activeTab === "CALENDAR" ? monthEnd : auditTo;
    const invoicePageSize = 500;
    const loadInvoiceRows = async (includeCustomerSnapshot: boolean) => {
      const rows: any[] = [];
      for (let offset = 0; ; offset += invoicePageSize) {
        const { data, error } = await supabase
          .from("sales_invoices")
          .select(includeCustomerSnapshot
            ? "id,invoice_number,invoice_date,status,total_amount,paid_amount,remaining_balance,customer_name_snap,sub_customer_name_snap,customer:customers!sales_invoices_customer_id_fkey(name_ar), sales_invoice_lines(product_id,product_size_id,size_label_snap,entered_quantity,base_quantity,weight_kg,historical_cogs,total_line_amount,is_scrap,is_superseded)"
            : "id,invoice_number,invoice_date,status,total_amount,paid_amount,remaining_balance,customer:customers!sales_invoices_customer_id_fkey(name_ar), sales_invoice_lines(product_id,product_size_id,size_label_snap,entered_quantity,base_quantity,weight_kg,historical_cogs,total_line_amount,is_scrap,is_superseded)")
          .gte("invoice_date", rangeFrom)
          .lte("invoice_date", rangeTo)
          .order("invoice_date", { ascending: false })
          .range(offset, offset + invoicePageSize - 1);
        if (error) return { data: null, error };
        rows.push(...(data || []));
        if ((data || []).length < invoicePageSize) return { data: rows, error: null };
      }
    };
    const loadSalesReturnRows = async () => {
      return await supabase
        .from("sales_returns")
        .select("id,return_date,total_refund_amount,status,original_invoice:sales_invoices(invoice_date,warehouse_id)")
        .limit(5000);
    };

    const loadSalesReturnLineRows = async () => {
      return await supabase
        .from("sales_return_lines")
        .select("sales_return_id,target_warehouse_id,historical_unit_cost,returned_quantity,product_id,reversal_of_line_id,original_line:sales_invoice_lines(conversion_factor)")
        .limit(5000);
    };

    const loadMovementRows = async () => {
      return await supabase
        .from("stock_movements")
        .select("product_id,warehouse_id,product_size_id,size_label_snap,quantity,source_doc_type,movement_at")
        .neq("source_doc_type", "LOAD_TEST")
        .order("movement_at", { ascending: false })
        .limit(5000);
    };

    const needCalendar = activeTab === "CALENDAR";
    const needAudit = activeTab === "AUDIT";
    const needDebt = activeTab === "DEBT_AGING";
    const needExpenses = activeTab === "EXPENSES";
    const needEmployees = activeTab === "EMPLOYEES";

    const okEmpty = Promise.resolve({ data: [] as any[], error: null });

    const [
      orgResult,
      productResult,
      invoiceResult,
      salesReturnResult,
      salesReturnLineResult,
      receiptResult,
      reservationResult,
      cashReceiptResult,
      expenseResult,
      movementResult,
      stockBalanceResult,
      customerResult,
      snapshotResult,
      supplierResult,
      warehouseResult,
      brandResult,
      sizeResult,
      supplierTxResult,
      supplierPayResult,
      employeeResult,
      empLedgerResult,
      contractorResult,
      conLedgerResult,
    ] = await Promise.race([Promise.all([
      supabase.from("organizations").select("id,name_ar,tax_number,commercial_reg,settings").limit(1).maybeSingle(),
      needAudit
        ? supabase.from("products").select("*, unit:units(name_ar), category:product_categories(name_ar)").eq("is_active", true).order("name_ar")
        : okEmpty,
      needCalendar || needAudit ? loadInvoiceRows(true) : okEmpty,
      needCalendar || needAudit ? loadSalesReturnRows() : okEmpty,
      needAudit ? loadSalesReturnLineRows() : okEmpty,
      needCalendar || needAudit
        ? supabase
            .from("goods_receipts")
            .select("id,receipt_number,receipt_date,supplier_id,status,goods_receipt_lines(base_unit_qty,total_line_cost)")
            .gte("receipt_date", rangeFrom)
            .lte("receipt_date", rangeTo)
            .order("receipt_date", { ascending: false })
            .limit(500)
        : okEmpty,
      needCalendar || needAudit
        ? supabase
            .from("reservations")
            .select("id,warehouse_id,reservation_number,reservation_date,status,total_amount,paid_amount,customer:customers!reservations_customer_id_fkey(name_ar), reservation_lines(product_id,base_quantity,fulfilled_base_qty)")
            .gte("reservation_date", rangeFrom)
            .lte("reservation_date", rangeTo)
            .order("reservation_date", { ascending: false })
            .limit(500)
        : okEmpty,
      needCalendar || needAudit
        ? supabase.from("receipts").select("id,receipt_number,receipt_date,amount,payment_method,verification_status,customer:customers(name_ar)").gte("receipt_date", rangeFrom).lte("receipt_date", rangeTo).order("receipt_date", { ascending: false }).limit(500)
        : okEmpty,
      needCalendar || needAudit || needExpenses
        ? supabase.from("expenses").select("*").gte("expense_date", rangeFrom).lte("expense_date", rangeTo).order("expense_date", { ascending: false }).limit(500)
        : okEmpty,
      needAudit ? loadMovementRows() : okEmpty,
      needAudit ? supabase.from("stock_balances").select("organization_id,warehouse_id,product_id,balance") : okEmpty,
      needDebt
        ? supabase.from("customers").select("*").is("parent_customer_id", null).order("current_balance", { ascending: false })
        : okEmpty,
      needAudit
        ? supabase.from("inventory_snapshots").select("*").order("created_at", { ascending: false }).limit(12)
        : okEmpty,
      needCalendar || needAudit
        ? supabase.from("suppliers").select("id,name_ar,current_balance").order("name_ar")
        : okEmpty,
      needAudit ? supabase.from("warehouses").select("id,name_ar,is_scrap_yard").eq("is_active", true).order("name_ar") : okEmpty,
      needAudit ? supabase.from("brands").select("id,name_ar,default_bag_weight_kg") : okEmpty,
      needAudit ? supabase.from("product_sizes").select("id,product_id,size_label,bag_weight_kg,stock_qty").eq("is_active", true).order("sort_order") : okEmpty,
      needAudit
        ? supabase.from("supplier_transactions").select("id,supplier_id,tx_date,tx_type,total_amount,status").gte("tx_date", rangeFrom).lte("tx_date", rangeTo)
        : okEmpty,
      needAudit
        ? supabase.from("payments").select("id,supplier_id,payment_date,amount,direction").gte("payment_date", rangeFrom).lte("payment_date", rangeTo)
        : okEmpty,
      needEmployees
        ? supabase.from("profiles").select("id,full_name,job_title,base_salary,commission_rate,current_balance,is_active").eq("is_active", true).order("full_name")
        : okEmpty,
      needEmployees
        ? supabase.from("employee_ledger_entries").select("id,employee_id,entry_date,entry_type,amount,signed_amount,notes").lte("entry_date", rangeTo).order("entry_date", { ascending: false })
        : okEmpty,
      needEmployees
        ? supabase.from("contractors").select("*").eq("is_active", true).order("name_ar")
        : okEmpty,
      needEmployees
        ? supabase.from("contractor_ledger_entries").select("id,contractor_id,entry_date,entry_type,amount,signed_amount,notes").lte("entry_date", rangeTo).order("entry_date", { ascending: false })
        : okEmpty,
    ]), timeoutPromise]);

    const { data: orgData, error: orgError } = orgResult;
    const { data: prods, error: productsError } = productResult;
    const { data: invs, error: invoicesError } = invoiceResult;
    const { data: salesReturnsRows, error: salesReturnsError } = salesReturnResult;
    const { data: salesReturnLineRows, error: salesReturnLinesError } = salesReturnLineResult;
    const { data: grs, error: purchasesError } = receiptResult;
    const { data: ress, error: reservationsError } = reservationResult;
    const { data: recs, error: receiptsError } = cashReceiptResult;
    const { data: exps, error: expensesError } = expenseResult;
    const { data: movs, error: movementsError } = movementResult;
    const { data: balances, error: stockBalancesError } = stockBalanceResult;
    const { data: custs, error: customersError } = customerResult;
    const { data: snaps, error: snapshotsError } = snapshotResult;
    const { data: sups, error: suppliersError } = supplierResult;
    const { data: whs, error: warehousesError } = warehouseResult;

    const supplierMap = new Map((sups || []).map((s: any) => [s.id, s.name_ar]));
    const enrichedPurchases = (grs || []).map((gr: any) => ({
      ...gr,
      supplier: gr.supplier_id ? { name_ar: supplierMap.get(gr.supplier_id) || "مورد" } : null,
    }));

    let invoiceRows: any[] | null = invs;
    if (invoicesError) {
      const { data: legacyInvoices, error: legacyInvoiceError } = await loadInvoiceRows(false);
      if (legacyInvoiceError) throw legacyInvoiceError;
      invoiceRows = legacyInvoices;
    }

    const failedQuery = [
      orgError,
      productsError,
      salesReturnsError,
      salesReturnLinesError,
      purchasesError,
      reservationsError,
      receiptsError,
      expensesError,
      movementsError,
      stockBalancesError,
      customersError,
      snapshotsError,
      suppliersError,
      warehousesError,
    ].find(Boolean);
    if (failedQuery) throw failedQuery;
    if (requestId !== loadSequence.current) return;

    setOrg(orgData);
    setProducts(prods || []);
    setInvoices(invoiceRows || []);
    setSalesReturns((salesReturnsRows || []).map((salesReturn: any) => ({
      ...salesReturn,
      original_invoice_date: Array.isArray(salesReturn.original_invoice)
        ? salesReturn.original_invoice[0]?.invoice_date
        : salesReturn.original_invoice?.invoice_date,
    })));
    setSalesReturnLines(salesReturnLineRows || []);
    setPurchases(enrichedPurchases);
    setReservations(ress || []);
    setReceipts(recs || []);
    setExpenses(exps || []);
    setStockMovements(movs || []);
    setStockBalances(balances || []);
    setWarehouses(whs || []);
    setCustomers(custs || []);
    setSuppliers(sups || []);
    setSupplierTxs(supplierTxResult.data || []);
    setSupplierPayments(supplierPayResult.data || []);
    setBrands(brandResult.data || []);
    setProductSizes(sizeResult.data || []);
    setEmployees(employeeResult.data || []);
    setEmployeeLedger(empLedgerResult.data || []);
    setContractors(contractorResult.data || []);
    setContractorLedger(conLedgerResult.data || []);
    setSnapshots(snaps || []);
    setLoadedDataKey(requestKey);
    } catch (error) {
      if (requestId === loadSequence.current) {
        setLoadError(error instanceof Error ? error.message : "تعذر تحميل بيانات التقرير.");
      }
    } finally {
      if (timeoutId !== undefined) window.clearTimeout(timeoutId);
      if (requestId === loadSequence.current) setLoading(false);
    }
  }, [activeTab, calYear, calMonth, customStart, customEnd, periodType, reportDataKey, selectedMonth]);

  useRealtimeRefresh(
    ["organizations", "products", "sales_invoices", "sales_invoice_lines", "sales_returns", "goods_receipts", "goods_receipt_lines", "reservations", "reservation_lines", "receipts", "expenses", "stock_movements", "stock_balances", "customers", "inventory_snapshots"],
    () => loadAllData(),
    () => !savingSnap
  );

  useEffect(() => {
    if (periodType === "CUSTOM" && customStart > customEnd) {
      loadSequence.current++;
      setLoading(false);
      setLoadedDataKey(null);
      setLoadError(null);
      return;
    }
    const timer = window.setTimeout(() => {
      void loadAllData();
    }, 150);
    return () => window.clearTimeout(timer);
  }, [activeTab, calYear, calMonth, customStart, customEnd, periodType, loadAllData]);

  // Build Daily Map for Calendar
  const dailyActivityMap = useMemo(() => {
    const map = new Map<string, { salesCount: number; salesTotal: number; returnsTotal: number; purchCount: number; resCount: number; recTotal: number; expTotal: number }>();
    const ensure = (dt: string) => {
      if (!map.has(dt)) map.set(dt, { salesCount: 0, salesTotal: 0, returnsTotal: 0, purchCount: 0, resCount: 0, recTotal: 0, expTotal: 0 });
      return map.get(dt)!;
    };
    aggregateDailyNetSales(invoices, salesReturns).forEach((dailySales, date) => {
      const e = ensure(date);
      e.salesCount = dailySales.invoiceCount;
      e.salesTotal = dailySales.netSalesTotal;
      e.returnsTotal = dailySales.returnsTotal;
    });
    purchases.filter((p) => p.status !== "CANCELLED").forEach((p) => { ensure(p.receipt_date).purchCount++; });
    reservations.filter((r) => r.status !== "CANCELLED").forEach((r) => { ensure(r.reservation_date).resCount++; });
    receipts.filter((r) => r.verification_status === "APPROVED").forEach((r) => {
      ensure(r.receipt_date).recTotal += Number(r.amount || 0);
    });
    expenses.forEach((x) => { ensure(x.expense_date).expTotal += Number(x.amount || 0); });
    return map;
  }, [invoices, salesReturns, purchases, reservations, receipts, expenses]);

  // Calendar Grid Days
  const calendarDays = useMemo(() => {
    const firstDay = new Date(calYear, calMonth, 1);
    const daysInMonth = new Date(calYear, calMonth + 1, 0).getDate();
    // Saturday = 0 in Arabic week (JS getDay(): Sun=0..Sat=6 -> Sat becomes (6+1)%7 = 0!)
    const startOffset = (firstDay.getDay() + 1) % 7;
    const cells: Array<{ dateStr: string | null; dayNum: number | null }> = [];
    for (let i = 0; i < startOffset; i++) cells.push({ dateStr: null, dayNum: null });
    for (let d = 1; d <= daysInMonth; d++) {
      const ds = `${calYear}-${String(calMonth + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
      cells.push({ dateStr: ds, dayNum: d });
    }
    return cells;
  }, [calYear, calMonth]);

  // Keep selectedDate synced inside displayed calYear/calMonth so switching to Dec 2025 jumps to an active Dec 2025 day
  useEffect(() => {
    const activeYm = `${calYear}-${String(calMonth + 1).padStart(2, "0")}`;
    if (selectedDate.startsWith(activeYm)) return;
    const monthDatesWithSales = Array.from(dailyActivityMap.entries())
      .filter(([dt, stats]) => dt.startsWith(activeYm) && (stats.salesCount + stats.purchCount + stats.resCount > 0 || stats.recTotal > 0 || stats.expTotal > 0))
      .map(([dt]) => dt)
      .sort();
    setSelectedDate(monthDatesWithSales[0] || `${activeYm}-01`);
  }, [calYear, calMonth, dailyActivityMap, selectedDate]);

  // Selected Day Details + Previous Day Comparison
  const prevDateStr = useMemo(() => {
    const d = new Date(`${selectedDate}T12:00:00`);
    d.setDate(d.getDate() - 1);
    return toYmd(d);
  }, [selectedDate]);

  const dayInvoices = invoices.filter((i) => i.invoice_date === selectedDate && i.status === "APPROVED");
  const dayPurchases = purchases.filter((p) => p.receipt_date === selectedDate && p.status !== "CANCELLED");
  const dayReservations = reservations.filter((r) => r.reservation_date === selectedDate);
  const dayReceipts = receipts.filter((r) => r.receipt_date === selectedDate);
  const dayExpenses = expenses.filter((e) => e.expense_date === selectedDate);

  const selectedDayStats = dailyActivityMap.get(selectedDate) || { salesCount: 0, salesTotal: 0, returnsTotal: 0, purchCount: 0, resCount: 0, recTotal: 0, expTotal: 0 };
  const prevDayStats = dailyActivityMap.get(prevDateStr) || { salesCount: 0, salesTotal: 0, returnsTotal: 0, purchCount: 0, resCount: 0, recTotal: 0, expTotal: 0 };

  // Audit Period Range Resolution
  const { periodStart, periodEnd, periodLabelAr } = useMemo(() => {
    const now = new Date();
    const todayStr = toYmd(now);
    if (periodType === "DAILY") {
      return {
        periodStart: todayStr,
        periodEnd: todayStr,
        periodLabelAr: `الجرد اليومي ليوم ${todayStr}`,
      };
    }
    if (periodType === "WEEKLY") {
      const start = new Date(now);
      start.setDate(now.getDate() - 6);
      const s = toYmd(start);
      return {
        periodStart: s,
        periodEnd: todayStr,
        periodLabelAr: `الجرد الأسبوعي (من ${s} إلى ${todayStr})`,
      };
    }
    if (periodType === "MONTHLY") {
      const [yy, mm] = selectedMonth.split("-").map(Number);
      const safeY = yy || now.getFullYear();
      const safeM = mm || now.getMonth() + 1;
      const lastDay = new Date(safeY, safeM, 0).getDate();
      const ym = `${safeY}-${String(safeM).padStart(2, "0")}`;
      return {
        periodStart: `${ym}-01`,
        periodEnd: `${ym}-${String(lastDay).padStart(2, "0")}`,
        periodLabelAr: `الجرد الشهري لشهر ${ym}`,
      };
    }
    if (periodType === "YEARLY") {
      const y = String(now.getFullYear());
      return {
        periodStart: `${y}-01-01`,
        periodEnd: `${y}-12-31`,
        periodLabelAr: `الجرد السنوي لعام ${y}`,
      };
    }
    return {
      periodStart: customStart,
      periodEnd: customEnd,
      periodLabelAr: `جرد فترة مخصصة (من ${customStart} إلى ${customEnd})`,
    };
  }, [periodType, selectedMonth, customStart, customEnd]);

  // Compile Period Audit Lines per Product & Warehouse + Outbound Weights per Item & Size
  const auditData = useMemo(() => {
    const brandMap = new Map(brands.map((b) => [b.id, b]));
    const sizeMap = new Map(productSizes.map((s) => [s.id, s]));
    const reservedByProdWh = new Map<string, number>();
    reservations
      .filter((r) => ["RESERVED", "PARTIAL_DELIVERY"].includes(r.status))
      .forEach((r) => {
        (r.reservation_lines || []).forEach((rl: any) => {
          const rem = Math.max(0, Number(rl.base_quantity || 0) - Number(rl.fulfilled_base_qty || 0));
          const key = `${rl.product_id}::${r.warehouse_id || ""}`;
          reservedByProdWh.set(key, (reservedByProdWh.get(key) || 0) + rem);
        });
      });

    const scrapWarehouseIds = new Set(
      warehouses.filter((warehouse) => Boolean(warehouse.is_scrap_yard)).map((warehouse) => warehouse.id)
    );
    const liveBalanceByProdWh = new Map<string, number>();
    stockBalances.forEach((b) => {
      const key = `${b.product_id}::${b.warehouse_id}`;
      liveBalanceByProdWh.set(key, (liveBalanceByProdWh.get(key) || 0) + Number(b.balance || 0));
    });

    const approvedReturns = new Map(
      salesReturns
        .filter((salesReturn) => salesReturn.status === "APPROVED")
        .map((salesReturn) => {
          const origInv = Array.isArray(salesReturn.original_invoice)
            ? salesReturn.original_invoice[0]
            : salesReturn.original_invoice;
          return [salesReturn.id, { date: salesReturn.return_date, warehouseId: origInv?.warehouse_id || "" }];
        })
    );

    const outboundBySizeRows: Array<{
      id: string;
      productName: string;
      sizeLabel: string;
      qty: number;
      weightKg: number;
      weightTons: number;
    }> = [];

    const visibleWarehouses = selectedAuditWarehouseId
      ? warehouses.filter((w) => w.id === selectedAuditWarehouseId)
      : warehouses;

    const lines: Array<{
      id: string;
      productId: string;
      warehouseId: string;
      warehouseName: string;
      code: string;
      name: string;
      unit: string;
      opening: number;
      inbound: number;
      outbound: number;
      outboundWeightKg: number;
      outboundWeightTons: number;
      outboundSizesSummary: string;
      reserved: number;
      closing: number;
      scrap: number;
      costValue: number;
      saleValue: number;
    }> = [];

    products.forEach((p) => {
      const unitName = String(p.unit?.name_ar || "وحدة");
      const brandBagKg = p.brand_id ? Number(brandMap.get(p.brand_id)?.default_bag_weight_kg || 0) : 0;
      const prodBagKg = Number(p.bag_weight_kg || 0);
      const productSizeBucket = new Map<string, { qty: number; weightKg: number }>();

      const whRowsForProduct: typeof lines = [];

      visibleWarehouses.forEach((wh) => {
        let inbound = 0;
        let outbound = 0;
        let outboundWeightKg = 0;
        let postPeriodNet = 0;
        const sizeBucket = new Map<string, { qty: number; weightKg: number }>();

        stockMovements.forEach((m) => {
          if (m.product_id !== p.id || m.warehouse_id !== wh.id || isExcludedPeriodMovement(m.source_doc_type)) return;
          const mDate = String(m.movement_at).slice(0, 10);
          const qty = Number(m.quantity || 0);
          if (mDate > periodEnd) {
            postPeriodNet += qty;
            return;
          }
          if (mDate >= periodStart && mDate <= periodEnd) {
            if (qty > 0) {
              inbound += qty;
            } else if (qty < 0) {
              const absQty = Math.abs(qty);
              outbound += absQty;
              const sizeInfo = m.product_size_id ? sizeMap.get(m.product_size_id) : null;
              const sizeLabel = m.size_label_snap || sizeInfo?.size_label || "بدون مقاس محدد";
              const effBagKg = resolveEffectiveBagWeightKg({
                sizeBagWeightKg: sizeInfo?.bag_weight_kg,
                productBagWeightKg: prodBagKg > 0 ? prodBagKg : null,
                brandDefaultBagWeightKg: brandBagKg > 0 ? brandBagKg : null,
              }) ?? 50;
              let moveWeightKg = Number(m.weight_kg || 0);
              if (moveWeightKg <= 0) {
                if (unitName.includes("طن")) moveWeightKg = absQty * 1000;
                else if (unitName.includes("كيلو") || unitName.includes("كجم")) moveWeightKg = absQty;
                else if (unitName.includes("شيكار") || prodBagKg > 0 || brandBagKg > 0 || sizeInfo?.bag_weight_kg) {
                  moveWeightKg = absQty * effBagKg;
                }
              }
              outboundWeightKg += moveWeightKg;
              const prevWhSize = sizeBucket.get(sizeLabel) || { qty: 0, weightKg: 0 };
              prevWhSize.qty += absQty;
              prevWhSize.weightKg += moveWeightKg;
              sizeBucket.set(sizeLabel, prevWhSize);

              const prevProdSize = productSizeBucket.get(sizeLabel) || { qty: 0, weightKg: 0 };
              prevProdSize.qty += absQty;
              prevProdSize.weightKg += moveWeightKg;
              productSizeBucket.set(sizeLabel, prevProdSize);
            }
          }
        });

        salesReturnLines.forEach((line) => {
          if (line.product_id !== p.id || line.reversal_of_line_id) return;
          const retInfo = approvedReturns.get(line.sales_return_id);
          const lineWhId = line.target_warehouse_id || retInfo?.warehouseId;
          if (!retInfo || (lineWhId && lineWhId !== wh.id)) return;
          const originalLine = Array.isArray(line.original_line) ? line.original_line[0] : line.original_line;
          const conversionFactor = Number(originalLine?.conversion_factor || 1);
          const qty = Number(line.returned_quantity || 0) * conversionFactor;
          if (retInfo.date > periodEnd) {
            postPeriodNet += qty;
          } else if (retInfo.date >= periodStart && retInfo.date <= periodEnd) {
            inbound += qty;
          }
        });

        const liveBal = liveBalanceByProdWh.get(`${p.id}::${wh.id}`) ?? 0;
        const closing = Number((liveBal - postPeriodNet).toFixed(3));
        const opening = Number((closing - inbound + outbound).toFixed(3));
        const reserved = Number((reservedByProdWh.get(`${p.id}::${wh.id}`) || 0).toFixed(3));
        const hasActivity = opening !== 0 || inbound !== 0 || outbound !== 0 || closing !== 0 || reserved !== 0;

        if (!hasActivity && !showZeroRows) return;
        if (!hasActivity && visibleWarehouses.length > 1) return;

        const outboundSizesSummary = Array.from(sizeBucket.entries())
          .map(([lbl, v]) => `${lbl}: ${Number(v.qty.toFixed(3))} (${kgToTons(v.weightKg)} طن)`)
          .join(" | ");

        const scrap = scrapWarehouseIds.has(wh.id) ? Number(Math.max(0, closing).toFixed(3)) : 0;
        const costValue = Math.max(0, closing) * Number(p.replacement_cost || 0);
        const saleValue = Math.max(0, closing) * Number(p.current_sale_price || 0);

        whRowsForProduct.push({
          id: `${p.id}::${wh.id}`,
          productId: p.id,
          warehouseId: wh.id,
          warehouseName: wh.name_ar,
          code: p.code,
          name: p.name_ar,
          unit: unitName,
          opening: Number(opening.toFixed(3)),
          inbound: Number(inbound.toFixed(3)),
          outbound: Number(outbound.toFixed(3)),
          outboundWeightKg: Math.round(outboundWeightKg * 100) / 100,
          outboundWeightTons: kgToTons(outboundWeightKg),
          outboundSizesSummary: outboundSizesSummary || "-",
          reserved,
          closing: calculatePeriodClosing(opening, inbound, outbound),
          scrap,
          costValue,
          saleValue,
        });
      });

      if (whRowsForProduct.length > 0) {
        lines.push(...whRowsForProduct);
      } else if (showZeroRows && visibleWarehouses.length > 0) {
        lines.push({
          id: `${p.id}::${visibleWarehouses[0].id}`,
          productId: p.id,
          warehouseId: visibleWarehouses[0].id,
          warehouseName: visibleWarehouses[0].name_ar,
          code: p.code,
          name: p.name_ar,
          unit: unitName,
          opening: 0,
          inbound: 0,
          outbound: 0,
          outboundWeightKg: 0,
          outboundWeightTons: 0,
          outboundSizesSummary: "-",
          reserved: 0,
          closing: 0,
          scrap: 0,
          costValue: 0,
          saleValue: 0,
        });
      }

      productSizeBucket.forEach((val, sizeLabel) => {
        if (val.qty === 0 && val.weightKg === 0) return;
        outboundBySizeRows.push({
          id: `${p.id}-${sizeLabel}`,
          productName: p.name_ar,
          sizeLabel,
          qty: Number(val.qty.toFixed(3)),
          weightKg: Math.round(val.weightKg * 100) / 100,
          weightTons: kgToTons(val.weightKg),
        });
      });
    });

    const periodInvoices = invoices.filter(
      (i) => i.status === "APPROVED" && i.invoice_date >= periodStart && i.invoice_date <= periodEnd
    );
    const periodDates = new Set(periodInvoices.map((invoice) => invoice.invoice_date));
    const activeSalesReturns = salesReturns.filter((salesReturn) => salesReturn.status !== "VOIDED");
    const periodReturnsTotal = activeSalesReturns
      .filter((salesReturn) => periodDates.has(salesReturn.original_invoice_date))
      .reduce((sum, salesReturn) => sum + Number(salesReturn.total_refund_amount || 0), 0);
    const grossSales = periodInvoices.reduce((sum, invoice) => sum + Number(invoice.total_amount || 0), 0);
    const totalSales = grossSales - periodReturnsTotal;
    const periodReturnIds = new Set(activeSalesReturns
      .filter((salesReturn) => periodDates.has(salesReturn.original_invoice_date))
      .map((salesReturn) => salesReturn.id));
    const periodReturnCogs = salesReturnLines
      .filter((line) => periodReturnIds.has(line.sales_return_id))
      .reduce((sum, line) => sum + Number(line.historical_unit_cost || 0) * Number(line.returned_quantity || 0), 0);
    const totalCogs = periodInvoices.reduce(
      (s, i) =>
        s +
        (i.sales_invoice_lines || [])
          .filter((l: any) => !l.is_superseded)
          .reduce((ls: number, l: any) => ls + Number(l.historical_cogs || 0), 0),
      0
    ) - periodReturnCogs;
    const totalReceipts = receipts
      .filter((r) => r.verification_status === "APPROVED" && r.receipt_date >= periodStart && r.receipt_date <= periodEnd)
      .reduce((s, r) => s + Number(r.amount || 0), 0);
    const totalExpenses = expenses
      .filter((e) => e.status !== "CANCELLED" && e.expense_date >= periodStart && e.expense_date <= periodEnd)
      .reduce((s, e) => s + Number(e.amount || 0), 0);

    const scrapWarehouseRows = warehouses
      .filter((warehouse) => Boolean(warehouse.is_scrap_yard))
      .map((warehouse) => {
        const quantity = stockBalances
          .filter((balance) => balance.warehouse_id === warehouse.id)
          .reduce((sum, balance) => sum + Number(balance.balance || 0), 0);
        return {
          warehouse: warehouse.name_ar,
          quantity: Number(Math.max(0, quantity).toFixed(3)),
        };
      });

    const productNameMap = new Map(products.map((p) => [p.id, `${p.name_ar} (${p.unit?.name_ar || "وحدة"})`]));
    const sizeStockRows = productSizes
      .filter((sz) => productNameMap.has(sz.product_id) && (Number(sz.stock_qty || 0) !== 0 || showZeroRows))
      .map((sz) => ({
        id: sz.id,
        productName: productNameMap.get(sz.product_id) || "-",
        sizeLabel: sz.size_label,
        stockQty: Number(Number(sz.stock_qty || 0).toFixed(3)),
      }));

    const activeSupplierRows = suppliers.map((s) => {
      const periodPurchases = purchases
        .filter((p) => p.supplier_id === s.id && p.status !== "CANCELLED")
        .reduce((sum, p) => sum + (p.goods_receipt_lines || []).reduce((ls: number, l: any) => ls + Number(l.total_line_cost || 0), 0), 0);
      const periodBills = supplierTxs
        .filter((tx) => tx.supplier_id === s.id && tx.status !== "CANCELLED" && tx.tx_type === "PURCHASE_BILL")
        .reduce((sum, tx) => sum + Number(tx.total_amount || 0), 0);
      const periodPaid = supplierPayments
        .filter((pm) => pm.supplier_id === s.id && pm.direction !== "REFUND")
        .reduce((sum, pm) => sum + Number(pm.amount || 0), 0);
      const periodRefunds = supplierPayments
        .filter((pm) => pm.supplier_id === s.id && pm.direction === "REFUND")
        .reduce((sum, pm) => sum + Number(pm.amount || 0), 0);
      return {
        id: s.id,
        name: s.name_ar,
        purchasesTotal: Number((periodPurchases + periodBills).toFixed(2)),
        paymentsTotal: Number(periodPaid.toFixed(2)),
        refundsTotal: Number(periodRefunds.toFixed(2)),
        currentBalance: Number(s.current_balance || 0),
      };
    });

    return {
      lines,
      outboundBySizeRows,
      sizeStockRows,
      activeSupplierRows,
      scrapWarehouseRows,
      totalSales,
      totalCogs,
      grossProfit: totalSales - totalCogs,
      totalReceipts,
      totalExpenses,
      totalStockCostValue: lines.reduce((s, l) => s + l.costValue, 0),
      totalOutboundWeightTons: kgToTons(lines.reduce((s, l) => s + l.outboundWeightKg, 0)),
    };
  }, [products, brands, productSizes, stockMovements, stockBalances, warehouses, selectedAuditWarehouseId, showZeroRows, reservations, invoices, salesReturns, salesReturnLines, receipts, expenses, suppliers, purchases, supplierTxs, supplierPayments, periodStart, periodEnd]);

  const customRangeError = periodType === "CUSTOM" && customStart > customEnd
    ? "تاريخ البداية يجب أن يكون قبل تاريخ النهاية أو مساويًا له."
    : null;
  const reportDataReady = !loading && !loadError && !customRangeError && loadedDataKey === reportDataKey;

  const reportBuildResult = useMemo<{ doc: ReportDocumentData | null; error: string | null }>(() => {
    if (!reportDataReady) return { doc: null, error: null };
    try {

    const todayDate = toYmd(today);
    let type: ReportType;
    let reportPeriodType: "CALENDAR" | AuditPeriodType;
    let reportStart: string;
    let reportEnd: string;
    let sections: ReportSection[];
    let kpis: ReportDocumentData["kpis"];

    if (activeTab === "AUDIT") {
      type = "INVENTORY_AUDIT";
      reportPeriodType = periodType;
      reportStart = periodStart;
      reportEnd = periodEnd;
      const columns: ReportSection["columns"] = [
        { key: "name", label: "الصنف", format: "text", align: "start" },
        { key: "warehouseName", label: "المخزن", format: "text", align: "start" },
        { key: "opening", label: "أول المدة", format: "quantity", align: "end" },
        { key: "inbound", label: "الوارد (+)", format: "quantity", align: "end" },
        { key: "outbound", label: "المنصرف (-)", format: "quantity", align: "end" },
        { key: "outboundWeightTons", label: "وزن المنصرف (طن)", format: "quantity", align: "end" },
        { key: "outboundWeightKg", label: "وزن المنصرف (كجم)", format: "number", align: "end" },
        { key: "outboundSizes", label: "المقاسات المنصرفة", format: "text", align: "start" },
        { key: "closing", label: "الختامي", format: "quantity", align: "end" },
        { key: "scrap", label: "التوالف", format: "quantity", align: "end" },
        { key: "reserved", label: "محجوز", format: "quantity", align: "end" },
        ...(pdfIncludePrices ? [{ key: "costValue", label: "قيمة التكلفة", format: "currency" as const, align: "end" as const }] : []),
      ];
      sections = [{
        title: "كشف حركة وأرصدة المخزون حسب المخزن وأوزان المنصرف",
        theme: "amber",
        columns,
        rows: auditData.lines.map((line) => ({
          id: line.id,
          cells: {
            name: `${line.name} (${line.unit})`,
            warehouseName: line.warehouseName,
            opening: line.opening,
            inbound: line.inbound,
            outbound: line.outbound,
            outboundWeightTons: line.outboundWeightTons,
            outboundWeightKg: line.outboundWeightKg,
            outboundSizes: line.outboundSizesSummary,
            closing: line.closing,
            scrap: line.scrap,
            reserved: line.reserved,
            costValue: line.costValue,
          },
          ...(line.closing < 0 ? { warning: "رصيد الصنف الختامي بالسالب" } : {}),
        })),
        totals: {
          opening: auditData.lines.reduce((s, l) => s + l.opening, 0),
          inbound: auditData.lines.reduce((s, l) => s + l.inbound, 0),
          outbound: auditData.lines.reduce((s, l) => s + l.outbound, 0),
          outboundWeightTons: auditData.lines.reduce((s, l) => s + l.outboundWeightTons, 0),
          outboundWeightKg: auditData.lines.reduce((s, l) => s + l.outboundWeightKg, 0),
          closing: auditData.lines.reduce((s, l) => s + l.closing, 0),
          scrap: auditData.lines.reduce((s, l) => s + l.scrap, 0),
          reserved: auditData.lines.reduce((s, l) => s + l.reserved, 0),
          ...(pdfIncludePrices ? { costValue: auditData.totalStockCostValue } : {}),
        },
      }, {
        title: "أرصدة المقاسات المسجلة للأصناف",
        theme: "emerald",
        columns: [
          { key: "productName", label: "الصنف", format: "text", align: "start" },
          { key: "sizeLabel", label: "المقاس", format: "text", align: "start" },
          { key: "stockQty", label: "الرصيد المسجل للمقاس", format: "quantity", align: "end" },
        ],
        rows: auditData.sizeStockRows.map((row) => ({
          id: row.id,
          cells: {
            productName: row.productName,
            sizeLabel: row.sizeLabel,
            stockQty: row.stockQty,
          },
        })),
        totals: {
          stockQty: auditData.sizeStockRows.reduce((s, r) => s + r.stockQty, 0),
        },
      }, {
        title: "تفصيل المنصرف حسب الصنف والمقاس والوزن",
        theme: "blue",
        columns: [
          { key: "productName", label: "الصنف", format: "text", align: "start" },
          { key: "sizeLabel", label: "المقاس", format: "text", align: "start" },
          { key: "qty", label: "الكمية المنصرفة", format: "quantity", align: "end" },
          { key: "weightKg", label: "الوزن (كجم)", format: "number", align: "end" },
          { key: "weightTons", label: "الوزن (طن)", format: "quantity", align: "end" },
        ],
        rows: auditData.outboundBySizeRows.map((row) => ({
          id: row.id,
          cells: {
            productName: row.productName,
            sizeLabel: row.sizeLabel,
            qty: row.qty,
            weightKg: row.weightKg,
            weightTons: row.weightTons,
          },
        })),
        totals: {
          qty: auditData.outboundBySizeRows.reduce((s, r) => s + r.qty, 0),
          weightKg: auditData.outboundBySizeRows.reduce((s, r) => s + r.weightKg, 0),
          weightTons: auditData.outboundBySizeRows.reduce((s, r) => s + r.weightTons, 0),
        },
      }, {
        title: "حركة وأرصدة الموردين النشطين",
        theme: "emerald",
        columns: [
          { key: "name", label: "المورد", format: "text", align: "start" },
          { key: "purchasesTotal", label: "مشتريات الفترة", format: "currency", align: "end" },
          { key: "paymentsTotal", label: "سداد للمورد", format: "currency", align: "end" },
          { key: "refundsTotal", label: "مرتجع نقدي من المورد", format: "currency", align: "end" },
          { key: "currentBalance", label: "الرصيد الحالي للمورد", format: "currency", align: "end" },
        ],
        rows: auditData.activeSupplierRows.map((row) => ({
          id: row.id,
          cells: {
            name: row.name,
            purchasesTotal: row.purchasesTotal,
            paymentsTotal: row.paymentsTotal,
            refundsTotal: row.refundsTotal,
            currentBalance: row.currentBalance,
          },
        })),
        totals: {
          purchasesTotal: auditData.activeSupplierRows.reduce((s, r) => s + r.purchasesTotal, 0),
          paymentsTotal: auditData.activeSupplierRows.reduce((s, r) => s + r.paymentsTotal, 0),
          refundsTotal: auditData.activeSupplierRows.reduce((s, r) => s + r.refundsTotal, 0),
          currentBalance: auditData.activeSupplierRows.reduce((s, r) => s + r.currentBalance, 0),
        },
      }, {
        title: "تفصيل مخزون التوالف حسب المخازن",
        theme: "slate",
        columns: [
          { key: "warehouse", label: "المخزن", format: "text", align: "start" },
          { key: "quantity", label: "رصيد التوالف الختامي", format: "quantity", align: "end" },
        ],
        rows: auditData.scrapWarehouseRows.map((row, index) => ({
          id: `scrap-${index}`,
          cells: { warehouse: row.warehouse, quantity: row.quantity },
        })),
        totals: {
          quantity: auditData.scrapWarehouseRows.reduce((sum, row) => sum + row.quantity, 0),
        },
      }];
      kpis = pdfIncludePrices ? [
        { label: "قيمة المخزون الختامي بالتكلفة", value: auditData.totalStockCostValue, format: "currency" },
        { label: "صافي المبيعات بعد المرتجعات", value: auditData.totalSales, format: "currency" },
        { label: "مجمل الربح التقديري", value: auditData.grossProfit, format: "currency" },
        { label: "إجمالي وزن المنصرف (طن)", value: auditData.totalOutboundWeightTons, format: "text" },
        { label: "المقبوضات المعتمدة", value: auditData.totalReceipts, format: "currency" },
        { label: "المصروفات خلال الفترة", value: auditData.totalExpenses, format: "currency" },
      ] : [
        { label: "الأصناف النشطة أو برصيد", value: auditData.lines.filter((l) => l.opening !== 0 || l.inbound !== 0 || l.outbound !== 0 || l.closing !== 0).length, format: "number" },
        { label: "إجمالي وزن المنصرف (طن)", value: auditData.totalOutboundWeightTons, format: "text" },
        { label: "أصناف برصيد سالب", value: auditData.lines.filter((line) => line.closing < 0).length, format: "number" },
      ];
    } else if (activeTab === "DEBT_AGING") {
      type = "DEBT_AGING";
      reportPeriodType = "CALENDAR";
      reportStart = todayDate;
      reportEnd = todayDate;
      const activeDebtCustomers = showZeroRows
        ? customers
        : customers.filter((c) => {
            const { debtorAmount, creditAdvanceAmount } = splitCustomerBalance(Number(c.current_balance || 0), Number(c.credit_balance || 0));
            return debtorAmount !== 0 || creditAdvanceAmount !== 0;
          });
      const overLimitCount = activeDebtCustomers.filter((customer) => {
        const balance = Number(customer.current_balance || 0);
        const limit = Number(customer.credit_limit || 0);
        return limit > 0 && balance > limit;
      }).length;
      const totalReceivables = activeDebtCustomers.reduce((sum, customer) => sum + splitCustomerBalance(Number(customer.current_balance || 0), Number(customer.credit_balance || 0)).debtorAmount, 0);
      const totalCredits = activeDebtCustomers.reduce((sum, customer) => sum + splitCustomerBalance(Number(customer.current_balance || 0), Number(customer.credit_balance || 0)).creditAdvanceAmount, 0);
      const debtorCount = activeDebtCustomers.filter((c) => splitCustomerBalance(Number(c.current_balance || 0), Number(c.credit_balance || 0)).debtorAmount > 0).length;
      const creditCount = activeDebtCustomers.filter((c) => splitCustomerBalance(Number(c.current_balance || 0), Number(c.credit_balance || 0)).creditAdvanceAmount > 0).length;
      sections = [{
        title: "مديونيات العملاء والأرصدة الدائنة وحدود الائتمان",
        theme: "blue",
        columns: [
          { key: "name", label: "العميل الرئيسي", format: "text", align: "start" },
          { key: "debtorBalance", label: "المديونية الحالية", format: "currency", align: "end" },
          { key: "creditAdvance", label: "رصيد دائن / دفعة مقدمة", format: "currency", align: "end" },
          { key: "limit", label: "حد الائتمان", format: "currency", align: "end" },
          { key: "status", label: "الموقف", format: "text", align: "start" },
        ],
        rows: activeDebtCustomers.map((customer) => {
          const { debtorAmount, creditAdvanceAmount } = splitCustomerBalance(Number(customer.current_balance || 0), Number(customer.credit_balance || 0));
          const limit = Number(customer.credit_limit || 0);
          const over = limit > 0 && debtorAmount > limit;
          const status = creditAdvanceAmount > 0
            ? "رصيد دائن / دفعة مقدمة"
            : over
              ? "متجاوز حد الائتمان"
              : debtorAmount > 0
                ? "مدين ضمن الحد"
                : "رصيد متزن (صفر)";
          return {
            id: customer.id,
            cells: {
              name: customer.name_ar,
              debtorBalance: debtorAmount,
              creditAdvance: creditAdvanceAmount,
              limit,
              status,
            },
            ...(over ? { warning: "تجاوز حد الائتمان" } : {}),
          };
        }),
        totals: { debtorBalance: totalReceivables, creditAdvance: totalCredits },
      }];
      kpis = [
        { label: "إجمالي المديونيات المستحقة", value: totalReceivables, format: "currency" },
        { label: "أرصدة دائنة / دفعات مقدمة", value: totalCredits, format: "currency" },
        { label: "عملاء عليهم مديونية", value: debtorCount, format: "number" },
        { label: "عملاء برصيد دائن", value: creditCount, format: "number" },
        { label: "متجاوزو حد الائتمان", value: overLimitCount, format: "number" },
      ];
    } else if (activeTab === "EXPENSES") {
      type = "EXPENSES";
      reportPeriodType = periodType;
      reportStart = periodStart;
      reportEnd = periodEnd;
      const periodExpenses = expenses.filter((e) => e.expense_date >= periodStart && e.expense_date <= periodEnd);
      const byCategory = new Map<string, { category: string; count: number; total: number }>();
      for (const exp of periodExpenses) {
        const cat = translateExpenseCategory(exp.category);
        const curr = byCategory.get(cat) || { category: cat, count: 0, total: 0 };
        curr.count += 1;
        curr.total += Number(exp.amount || 0);
        byCategory.set(cat, curr);
      }
      const categoryRows = Array.from(byCategory.values()).sort((a, b) => b.total - a.total);
      const totalExp = periodExpenses.reduce((s, e) => s + Number(e.amount || 0), 0);
      sections = [{
        title: "ملخص المصروفات حسب البند",
        theme: "rose",
        columns: [
          { key: "category", label: "البند / التصنيف", format: "text", align: "start" },
          { key: "count", label: "عدد السندات", format: "number", align: "end" },
          { key: "total", label: "إجمالي المصروف", format: "currency", align: "end" },
        ],
        rows: categoryRows.map((c) => ({
          id: `exp-cat-${c.category}`,
          cells: { category: c.category, count: c.count, total: c.total },
        })),
        totals: { count: periodExpenses.length, total: totalExp },
      }, {
        title: "كشف سندات المصروفات التفصيلي",
        theme: "amber",
        columns: [
          { key: "date", label: "التاريخ", format: "text", align: "start" },
          { key: "category", label: "التصنيف", format: "text", align: "start" },
          { key: "description", label: "البيان / المستفيد", format: "text", align: "start" },
          { key: "amount", label: "المبلغ", format: "currency", align: "end" },
        ],
        rows: periodExpenses.map((e) => ({
          id: e.id,
          cells: {
            date: e.expense_date,
            category: translateExpenseCategory(e.category),
            description: e.notes || e.paid_to || "-",
            amount: Number(e.amount || 0),
          },
        })),
        totals: { amount: totalExp },
      }];
      kpis = [
        { label: "إجمالي المصروفات", value: totalExp, format: "currency" },
        { label: "عدد سندات المصروف", value: periodExpenses.length, format: "number" },
        { label: "أكبر بند مصروف", value: categoryRows[0]?.category || "-", format: "text" },
        { label: "متوسط السند", value: periodExpenses.length > 0 ? totalExp / periodExpenses.length : 0, format: "currency" },
      ];
    } else if (activeTab === "EMPLOYEES") {
      type = "EMPLOYEES";
      reportPeriodType = periodType;
      reportStart = periodStart;
      reportEnd = periodEnd;
      const empRows = employees.map((emp) => {
        const priorRows = employeeLedger.filter((l) => l.employee_id === emp.id && l.entry_date < periodStart);
        const openingBalance = priorRows.reduce((s, r) => s + Number(r.signed_amount ?? r.amount ?? 0), 0);
        const rows = employeeLedger.filter((l) => l.employee_id === emp.id && l.entry_date >= periodStart && l.entry_date <= periodEnd);
        const sumType = (t: string) => rows.filter((r) => r.entry_type === t).reduce((s, r) => s + Number(r.amount || 0), 0);
        return {
          id: emp.id,
          name: emp.full_name || "موظف",
          jobTitle: emp.job_title || "-",
          openingBalance,
          salaries: sumType("SALARY"),
          advances: sumType("ADVANCE"),
          commissions: sumType("COMMISSION"),
          deductions: sumType("DEDUCTION"),
          settlements: sumType("SETTLEMENT"),
          currentBalance: Number(emp.current_balance || 0),
        };
      });
      const conRows = contractors.map((con) => {
        const priorRows = contractorLedger.filter((l) => l.contractor_id === con.id && l.entry_date < periodStart);
        const openingBalance = priorRows.reduce((s, r) => s + Number(r.signed_amount ?? r.amount ?? 0), 0);
        const rows = contractorLedger.filter((l) => l.contractor_id === con.id && l.entry_date >= periodStart && l.entry_date <= periodEnd);
        const accrued = rows.filter((r) => r.entry_type === "COMMISSION").reduce((s, r) => s + Number(r.amount || 0), 0);
        const settled = rows.filter((r) => r.entry_type === "SETTLEMENT").reduce((s, r) => s + Number(r.amount || 0), 0);
        return {
          id: con.id,
          name: con.name_ar,
          rule: con.commission_type === "PERCENT" ? `${Number(con.commission_value || 0)}%` : formatCurrency(Number(con.commission_value || 0)),
          openingBalance,
          accrued,
          settled,
          currentBalance: Number(con.current_balance || 0),
        };
      });
      const totalAdv = empRows.reduce((s, r) => s + r.advances, 0);
      const totalComm = empRows.reduce((s, r) => s + r.commissions, 0);
      const totalEmpOpening = empRows.reduce((s, r) => s + r.openingBalance, 0);
      const totalConOpening = conRows.reduce((s, r) => s + r.openingBalance, 0);
      const totalEmpBal = empRows.reduce((s, r) => s + r.currentBalance, 0);
      const totalConBal = conRows.reduce((s, r) => s + r.currentBalance, 0);
      sections = [{
        title: "كشف حسابات الموظفين والمناديب (الرواتب والسلف والعمولات)",
        theme: "violet",
        columns: [
          { key: "name", label: "الموظف", format: "text", align: "start" },
          { key: "jobTitle", label: "المسمى", format: "text", align: "start" },
          { key: "openingBalance", label: "رصيد سابق", format: "currency", align: "end" },
          { key: "salaries", label: "رواتب الفترة", format: "currency", align: "end" },
          { key: "commissions", label: "عمولات الفترة", format: "currency", align: "end" },
          { key: "advances", label: "السلف المسحوبة", format: "currency", align: "end" },
          { key: "deductions", label: "الخصومات", format: "currency", align: "end" },
          { key: "settlements", label: "التسويات المصروفة", format: "currency", align: "end" },
          { key: "currentBalance", label: "الرصيد التراكمي الحالي", format: "currency", align: "end" },
        ],
        rows: empRows.map((r) => ({ id: r.id, cells: r })),
        totals: {
          openingBalance: totalEmpOpening,
          salaries: empRows.reduce((s, r) => s + r.salaries, 0),
          commissions: totalComm,
          advances: totalAdv,
          deductions: empRows.reduce((s, r) => s + r.deductions, 0),
          settlements: empRows.reduce((s, r) => s + r.settlements, 0),
          currentBalance: totalEmpBal,
        },
      }, {
        title: "كشف حسابات وعمولات المقاولين النشطين",
        theme: "emerald",
        columns: [
          { key: "name", label: "المقاول", format: "text", align: "start" },
          { key: "rule", label: "نظام العمولة", format: "text", align: "start" },
          { key: "openingBalance", label: "رصيد سابق", format: "currency", align: "end" },
          { key: "accrued", label: "عمولات مستحقة بالفترة", format: "currency", align: "end" },
          { key: "settled", label: "تسويات مدفوعة بالفترة", format: "currency", align: "end" },
          { key: "currentBalance", label: "الرصيد التراكمي الحالي", format: "currency", align: "end" },
        ],
        rows: conRows.map((r) => ({ id: r.id, cells: r })),
        totals: {
          openingBalance: totalConOpening,
          accrued: conRows.reduce((s, r) => s + r.accrued, 0),
          settled: conRows.reduce((s, r) => s + r.settled, 0),
          currentBalance: totalConBal,
        },
      }];
      kpis = [
        { label: "إجمالي أرصدة الموظفين المستحقة", value: totalEmpBal, format: "currency" },
        { label: "سلف الموظفين بالفترة", value: totalAdv, format: "currency" },
        { label: "عمولات الموظفين بالفترة", value: totalComm, format: "currency" },
        { label: "أرصدة المقاولين المستحقة", value: totalConBal, format: "currency" },
      ];
    } else {
      type = "DAY_DETAIL";
      reportPeriodType = "CALENDAR";
      reportStart = selectedDate;
      reportEnd = selectedDate;
      const approvedReceipts = dayReceipts.filter((receipt) => receipt.verification_status === "APPROVED");
      const activeReservations = dayReservations.filter((reservation) => reservation.status !== "CANCELLED");
      const saleTotal = dayInvoices.reduce((sum, invoice) => sum + Number(invoice.total_amount || 0), 0);
      const receiptTotal = approvedReceipts.reduce((sum, receipt) => sum + Number(receipt.amount || 0), 0);
      const expenseTotal = dayExpenses.reduce((sum, expense) => sum + Number(expense.amount || 0), 0);
      const hasCategory = (category: "SALES" | "PURCHASES" | "FINANCE" | "RESERVATIONS") => dayTypeFilter === "ALL" || dayTypeFilter === category;
      sections = [];

      if (hasCategory("SALES")) sections.push({
        title: `فواتير البيع المعتمدة (${dayInvoices.length})`,
        theme: "emerald",
        columns: [
          { key: "number", label: "رقم الفاتورة", format: "text", align: "start" },
          { key: "customer", label: "العميل / الفرع", format: "text", align: "start" },
          { key: "amount", label: "قيمة الفاتورة", format: "currency", align: "end" },
        ],
        rows: dayInvoices.map((invoice) => ({ id: invoice.id, cells: {
          number: invoice.invoice_number,
          customer: invoice.sub_customer_name_snap
            ? `${invoice.customer_name_snap || invoice.customer?.name_ar} — (${invoice.sub_customer_name_snap})`
            : (invoice.customer_name_snap || invoice.customer?.name_ar || "نقدي"),
          amount: Number(invoice.total_amount || 0),
        } })),
        totals: { amount: saleTotal },
      });
      if (hasCategory("RESERVATIONS")) sections.push({
        title: `الحجوزات الجديدة (${activeReservations.length})`,
        theme: "amber",
        columns: [
          { key: "number", label: "رقم الحجز", format: "text", align: "start" },
          { key: "customer", label: "العميل", format: "text", align: "start" },
          { key: "amount", label: "قيمة الحجز", format: "currency", align: "end" },
        ],
        rows: activeReservations.map((reservation) => ({ id: reservation.id, cells: {
          number: reservation.reservation_number,
          customer: reservation.customer?.name_ar || "-",
          amount: Number(reservation.total_amount || 0),
        } })),
        totals: { amount: activeReservations.reduce((sum, reservation) => sum + Number(reservation.total_amount || 0), 0) },
      });
      if (hasCategory("PURCHASES")) sections.push({
        title: `استلام المشتريات (${dayPurchases.length})`,
        theme: "blue",
        columns: [
          { key: "number", label: "رقم الاستلام", format: "text", align: "start" },
          { key: "supplier", label: "المورد", format: "text", align: "start" },
          { key: "items", label: "عدد البنود", format: "number", align: "end" },
          { key: "amount", label: "إجمالي التكلفة", format: "currency", align: "end" },
        ],
        rows: dayPurchases.map((purchase) => ({ id: purchase.id, cells: {
          number: purchase.receipt_number,
          supplier: purchase.supplier?.name_ar || "مورد",
          items: (purchase.goods_receipt_lines || []).length,
          amount: (purchase.goods_receipt_lines || []).reduce((sum: number, line: any) => sum + Number(line.total_line_cost || 0), 0),
        } })),
        totals: {
          items: dayPurchases.reduce((sum, purchase) => sum + (purchase.goods_receipt_lines || []).length, 0),
          amount: dayPurchases.reduce((sum, purchase) => sum + (purchase.goods_receipt_lines || []).reduce((lineSum: number, line: any) => lineSum + Number(line.total_line_cost || 0), 0), 0),
        },
      });
      if (hasCategory("FINANCE")) {
        sections.push({
          title: `المقبوضات المعتمدة (${approvedReceipts.length})`,
          theme: "violet",
          columns: [
            { key: "number", label: "رقم السند", format: "text", align: "start" },
            { key: "customer", label: "العميل", format: "text", align: "start" },
            { key: "method", label: "الطريقة", format: "text", align: "start" },
            { key: "amount", label: "المبلغ", format: "currency", align: "end" },
          ],
          rows: approvedReceipts.map((receipt) => ({ id: receipt.id, cells: {
            number: receipt.receipt_number,
            customer: receipt.customer?.name_ar || "عام",
            method: translatePaymentMethod(receipt.payment_method),
            amount: Number(receipt.amount || 0),
          } })),
          totals: { amount: receiptTotal },
        });
        sections.push({
          title: `المصروفات (${dayExpenses.length})`,
          theme: "rose",
          columns: [
            { key: "category", label: "التصنيف", format: "text", align: "start" },
            { key: "description", label: "البيان", format: "text", align: "start" },
            { key: "amount", label: "المبلغ", format: "currency", align: "end" },
          ],
          rows: dayExpenses.map((expense) => ({ id: expense.id, cells: {
            category: translateExpenseCategory(expense.category),
            description: expense.notes || expense.paid_to || "-",
            amount: Number(expense.amount || 0),
          } })),
          totals: { amount: expenseTotal },
        });
      }
      kpis = [
        { label: "صافي مبيعات اليوم بعد المرتجعات", value: selectedDayStats.salesTotal, format: "currency" },
        { label: "إجمالي فواتير البيع", value: saleTotal, format: "currency" },
        { label: "المقبوضات المعتمدة", value: receiptTotal, format: "currency" },
        { label: "المصروفات", value: expenseTotal, format: "currency" },
      ];
    }

    const parsed = reportDocumentSchema.parse({
      type,
      periodType: reportPeriodType,
      periodStart: reportStart,
      periodEnd: reportEnd,
      title: reportTitle(type, reportPeriodType, reportStart, reportEnd),
      periodLabel: `${reportStart} إلى ${reportEnd}`,
      fileName: reportFileName(type, reportPeriodType, reportStart, reportEnd),
      generatedAt: new Date().toISOString(),
      includeZeroRows: showZeroRows,
      includeSignatures: pdfIncludeSignatures,
      organization: {
        name: normalizeCompanyName(org?.name_ar),
        branch: org?.settings?.branch_name || "جميع الفروع",
        address: org?.settings?.address || undefined,
        hotline: org?.settings?.hotline || undefined,
        taxNumber: org?.tax_number || undefined,
        commercialReg: org?.commercial_reg || undefined,
      },
      kpis,
      sections,
    });
    return { doc: parsed, error: null };
    } catch (err) {
      return {
        doc: null,
        error: err instanceof Error ? `تعذر بناء التقرير: ${err.message}` : "تعذر بناء بيانات التقرير لهذه الفترة.",
      };
    }
  }, [reportDataReady, activeTab, periodType, periodStart, periodEnd, selectedDate, dayTypeFilter, dayInvoices, dayPurchases, dayReservations, dayReceipts, dayExpenses, selectedDayStats.salesTotal, auditData, customers, expenses, employees, employeeLedger, contractors, contractorLedger, org, pdfIncludePrices, pdfIncludeSignatures, showZeroRows, today]);

  const reportDocument = reportBuildResult.doc;
  const reportBuildError = reportBuildResult.error;

  const handleDownloadExcel = () => {
    if (!reportDataReady || !reportDocument) return;
    const wb = XLSX.utils.book_new();
    reportDocument.sections.forEach((section, idx) => {
      const sheetRows = section.rows.map((row) => {
        const obj: Record<string, any> = {};
        section.columns.forEach((col) => {
          obj[col.label] = row.cells[col.key] ?? "";
        });
        return obj;
      });
      if (sheetRows.length === 0) return;
      const ws = XLSX.utils.json_to_sheet(sheetRows);
      const sheetName = section.title.slice(0, 28) || `تقرير_${idx + 1}`;
      XLSX.utils.book_append_sheet(wb, ws, sheetName.replace(/[:\\/?*\[\]]/g, " "));
    });
    if (wb.SheetNames.length === 0) {
      alert("لا توجد صفوف قابلة للتصدير في هذه الفترة.");
      return;
    }
    XLSX.writeFile(wb, `${reportDocument.fileName}.xlsx`);
  };

  const handlePrintReport = () => {
    if (!reportDataReady || !reportDocument || reportAction) return;
    setReportActionError(null);
    window.print();
  };

  const handleDownloadPdf = async () => {
    if (!reportDataReady || !reportDocument || reportAction) return;
    setReportAction("pdf");
    setReportActionError(null);
    try {
      const response = await fetch("/api/reports/pdf", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(reportDocument),
      });
      if (!response.ok) {
        const result = await response.json().catch(() => null);
        throw new Error(result?.error || "تعذر تنزيل ملف PDF.");
      }
      const pdf = await response.blob();
      const objectUrl = URL.createObjectURL(pdf);
      const link = document.createElement("a");
      link.href = objectUrl;
      link.download = `${reportDocument.fileName}.pdf`;
      link.click();
      URL.revokeObjectURL(objectUrl);
    } catch (error) {
      setReportActionError(error instanceof Error ? error.message : "تعذر تنزيل ملف PDF.");
    } finally {
      setReportAction(null);
    }
  };

  const handleSaveSnapshot = async () => {
    setSavingSnap(true);
    try {
      await saveInventorySnapshotAction({
        snapshot_title: periodLabelAr,
        period_type: periodType,
        period_start: periodStart,
        period_end: periodEnd,
        summary_json: {
          totalSales: auditData.totalSales,
          totalCogs: auditData.totalCogs,
          grossProfit: auditData.grossProfit,
          totalStockCostValue: auditData.totalStockCostValue,
        },
        lines_json: auditData.lines,
      });
      await loadAllData();
      alert(`تم حفظ لقطة "${periodLabelAr}" في الأرشيف بنجاح!`);
    } catch (err: any) {
      alert(err.message);
    } finally {
      setSavingSnap(false);
    }
  };

  return (
    <AppShell title="التقارير" breadcrumb="التقارير">
      <div className="space-y-6">
        <div className="flex min-h-10 items-center justify-between gap-2 print:hidden">
          <h1 className="flex items-center gap-2 text-base font-extrabold leading-none">
            <BarChart3 className="h-5 w-5 shrink-0 text-[#713711]" aria-hidden="true" />
            التقارير
          </h1>
          <div className="flex shrink-0 items-center gap-1" role="group" aria-label="إجراءات التقرير الحالي">
            {activeTab === "AUDIT" && (
              <Button className="h-9 px-2.5 text-xs" variant="secondary" onClick={handleSaveSnapshot} disabled={savingSnap || !reportDataReady || !reportDocument}>
                <Save className="h-4 w-4" aria-hidden="true" />
                <span>{savingSnap ? "جاري الحفظ" : "حفظ"}</span>
              </Button>
            )}
            <Button className="h-9 px-2.5 text-xs" variant="outline" onClick={handlePrintReport} disabled={!reportDataReady || !reportDocument || reportAction !== null}>
              <Printer className="h-4 w-4" aria-hidden="true" />
              <span>{reportAction === "print" ? "جاري الفتح" : "طباعة"}</span>
            </Button>
            <Button className="h-9 px-2.5 text-xs" variant="outline" onClick={handleDownloadExcel} disabled={!reportDataReady || !reportDocument || reportAction !== null}>
              <span>تصدير Excel</span>
            </Button>
            <Button className="h-9 px-2.5 text-xs" variant="default" onClick={handleDownloadPdf} disabled={!reportDataReady || !reportDocument || reportAction !== null}>
              <span>{reportAction === "pdf" ? "جاري التنزيل" : "تنزيل PDF"}</span>
            </Button>
          </div>
        </div>

        {loading && <p role="status" aria-live="polite" className="text-sm font-bold text-[#374151]">جار تحميل بيانات التقرير. ستتاح الطباعة والتنزيل بعد اكتمال التحميل.</p>}
        {loadError && (
          <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-rose-700 bg-rose-50 p-3 text-sm font-bold text-rose-900">
            <span>تعذر تحميل بيانات التقرير: {loadError} لا يمكن الطباعة أو التنزيل حتى تنجح إعادة المحاولة.</span>
            <Button size="sm" variant="outline" onClick={() => void loadAllData()}>إعادة المحاولة</Button>
          </div>
        )}
        {reportActionError && <p role="alert" className="text-sm font-bold text-rose-900">{reportActionError}</p>}

        <div className="flex w-full flex-wrap gap-1.5 rounded-lg border border-border bg-surface p-1.5 print:hidden" role="group" aria-label="اختيار التقرير">
          <button
            type="button"
            onClick={() => switchTab("CALENDAR")}
            aria-pressed={activeTab === "CALENDAR"}
            className={`inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-md px-3 text-xs font-extrabold transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#172334] ${
              activeTab === "CALENDAR" ? "bg-[#713711] text-white" : "text-[#374151] hover:bg-gray-100"
            }`}
          >
            <CalendarIcon className="h-4 w-4" aria-hidden="true" />
            <span>الحركة اليومية</span>
          </button>
          <button
            type="button"
            onClick={() => switchTab("AUDIT")}
            aria-pressed={activeTab === "AUDIT"}
            className={`inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-md px-3 text-xs font-extrabold transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#172334] ${
              activeTab === "AUDIT" ? "bg-[#713711] text-white" : "text-[#374151] hover:bg-gray-100"
            }`}
          >
            <Boxes className="h-4 w-4" aria-hidden="true" />
            <span>الجرد الشامل</span>
          </button>
          <button
            type="button"
            onClick={() => switchTab("DEBT_AGING")}
            aria-pressed={activeTab === "DEBT_AGING"}
            className={`inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-md px-3 text-xs font-extrabold transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#172334] ${
              activeTab === "DEBT_AGING" ? "bg-[#713711] text-white" : "text-[#374151] hover:bg-gray-100"
            }`}
          >
            <Users className="h-4 w-4" aria-hidden="true" />
            <span>مديونيات العملاء</span>
          </button>
          <button
            type="button"
            onClick={() => switchTab("EXPENSES")}
            aria-pressed={activeTab === "EXPENSES"}
            className={`inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-md px-3 text-xs font-extrabold transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#172334] ${
              activeTab === "EXPENSES" ? "bg-[#713711] text-white" : "text-[#374151] hover:bg-gray-100"
            }`}
          >
            <Receipt className="h-4 w-4" aria-hidden="true" />
            <span>تقرير المصروفات</span>
          </button>
          <button
            type="button"
            onClick={() => switchTab("EMPLOYEES")}
            aria-pressed={activeTab === "EMPLOYEES"}
            className={`inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-md px-3 text-xs font-extrabold transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#172334] ${
              activeTab === "EMPLOYEES" ? "bg-[#713711] text-white" : "text-[#374151] hover:bg-gray-100"
            }`}
          >
            <UserCheck className="h-4 w-4" aria-hidden="true" />
            <span>حسابات الموظفين والمقاولين</span>
          </button>
        </div>

        {/* ============================================================
            TAB 1: MONTHLY INTERACTIVE CALENDAR
           ============================================================ */}
        {activeTab === "CALENDAR" && (
          <div className="space-y-6">
            <div className="space-y-3 print:hidden">
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-gradient-to-l from-amber-50 to-white px-4 py-3 shadow-xs print:hidden">
                <div className="flex items-center gap-2">
                  <span className="text-sm font-black text-[#713711]">
                    تقويم الشهر: {ARABIC_MONTHS[calMonth]} {calYear}
                  </span>
                  <input
                    type="month"
                    dir="ltr"
                    aria-label="اختيار الشهر والسنة مباشرة"
                    value={`${calYear}-${String(calMonth + 1).padStart(2, "0")}`}
                    onChange={(e) => {
                      const [yy, mm] = e.target.value.split("-").map(Number);
                      if (yy && mm) {
                        setCalYear(yy);
                        setCalMonth(mm - 1);
                      }
                    }}
                    className="rounded-lg border border-amber-300 bg-white px-2.5 py-1 text-xs font-mono font-bold"
                  />
                </div>
                <div className="flex items-center gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      if (calMonth === 0) { setCalMonth(11); setCalYear((y) => y - 1); }
                      else setCalMonth((m) => m - 1);
                    }}
                  >
                    <ChevronRight className="w-4 h-4" />
                    <span>الشهر السابق</span>
                  </Button>
                  <Button
                    size="sm"
                    variant="soft"
                    onClick={() => {
                      setCalYear(today.getFullYear());
                      setCalMonth(today.getMonth());
                      setSelectedDate(toYmd(today));
                    }}
                  >
                    اليوم
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      if (calMonth === 11) { setCalMonth(0); setCalYear((y) => y + 1); }
                      else setCalMonth((m) => m + 1);
                    }}
                  >
                    <span>الشهر التالي</span>
                    <ChevronLeft className="w-4 h-4" />
                  </Button>
                </div>
              </div>

              {/* 7-column Grid */}
              <div className="min-w-0 pb-1">
              <div className="grid grid-cols-7 gap-1 text-center text-[9px] sm:gap-2 sm:text-xs">
                {ARABIC_DAYS.map((d) => (
                  <div key={d} className="min-w-0 break-words rounded-lg bg-gray-50 px-0.5 py-1.5 font-extrabold text-muted sm:px-1">{d}</div>
                ))}
                {calendarDays.map((cell, idx) => {
                  if (!cell.dateStr) return <div key={`empty-${idx}`} className="min-h-[76px] bg-gray-50/40 rounded-xl" />;
                  const stats = dailyActivityMap.get(cell.dateStr);
                  const isSel = cell.dateStr === selectedDate;
                  const hasAny = stats && (stats.salesCount + stats.purchCount + stats.resCount > 0 || stats.returnsTotal > 0 || stats.recTotal > 0 || stats.expTotal > 0);
                  return (
                    <button
                      key={cell.dateStr}
                      type="button"
                      onClick={() => setSelectedDate(cell.dateStr!)}
                      className={`min-h-[60px] sm:h-24 p-1 sm:p-2 rounded-lg sm:rounded-xl border text-right flex flex-col justify-between min-w-0 overflow-hidden transition-all ${
                        isSel
                          ? "border-brand bg-brand-soft ring-2 ring-brand/30"
                          : hasAny
                          ? "border-emerald-200 bg-emerald-50/30 hover:border-brand"
                          : "border-border bg-white hover:bg-gray-50"
                      }`}
                    >
                      <div className="flex justify-between items-center gap-0.5 w-full min-w-0">
                        <span className={`font-black text-xs sm:text-sm shrink-0 ${isSel ? "text-brand-dark" : "text-foreground"}`}>{cell.dayNum}</span>
                        {stats && stats.salesCount > 0 && (
                          <>
                            <span className="sm:hidden text-[9px] px-1 py-0.5 rounded bg-brand text-white font-bold leading-none shrink-0">{stats.salesCount}ف</span>
                            <span className="hidden sm:inline text-[10px] px-1.5 py-0.5 rounded bg-brand text-white font-bold shrink-0">{stats.salesCount} فاتورة</span>
                          </>
                        )}
                      </div>
                      <div className="w-full space-y-0.5 text-[9px] leading-tight sm:text-[11px] min-w-0">
                        {stats && (stats.salesCount > 0 || stats.returnsTotal > 0) && (
                          <>
                            <div className="sm:hidden w-full truncate font-bold text-emerald-700" title={formatCurrency(stats.salesTotal)}>
                              {Math.round(stats.salesTotal).toLocaleString("en-US")}
                            </div>
                            <div className="hidden sm:block break-words font-bold text-emerald-700">صافي: {formatCurrency(stats.salesTotal)}</div>
                          </>
                        )}
                        {stats && stats.purchCount > 0 && (
                          <div className="hidden sm:block break-words font-bold text-blue-700">توريد: {stats.purchCount}</div>
                        )}
                        {stats && stats.resCount > 0 && (
                          <div className="hidden sm:block break-words font-bold text-amber-700">حجز: {stats.resCount}</div>
                        )}
                        {stats && (stats.purchCount > 0 || stats.resCount > 0) && (
                          <div className="sm:hidden flex items-center gap-1 pt-0.5">
                            {stats.purchCount > 0 && <span className="w-1.5 h-1.5 rounded-full bg-blue-600" aria-label={`توريد ${stats.purchCount}`} />}
                            {stats.resCount > 0 && <span className="w-1.5 h-1.5 rounded-full bg-amber-500" aria-label={`حجز ${stats.resCount}`} />}
                          </div>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
              </div>
            </div>

            {/* Selected Day Details */}
            <div className="bg-surface border border-border rounded-card p-5 shadow-card space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b pb-3 print:hidden">
                <div>
                  <h2 className="text-base font-extrabold text-[#713711]">تفاصيل الحركة يوم: <bdi dir="ltr">{selectedDate}</bdi></h2>
                  <p className="break-words text-xs text-muted">
                    صافي المبيعات بعد المرتجعات ليوم <bdi dir="ltr">{selectedDate}</bdi>: {formatCurrency(selectedDayStats.salesTotal)}، مقابل صافي المبيعات بعد المرتجعات ليوم <bdi dir="ltr">{prevDateStr}</bdi>: {formatCurrency(prevDayStats.salesTotal)}
                  </p>
                </div>
                <div className="grid w-full grid-cols-2 gap-1.5 sm:flex sm:w-auto sm:flex-wrap" role="group" aria-label="تصفية حركة اليوم">
                  {[
                    { key: "ALL", label: "الكل" },
                    { key: "SALES", label: `فواتير (${dayInvoices.length})` },
                    { key: "RESERVATIONS", label: `حجوزات (${dayReservations.length})` },
                    { key: "PURCHASES", label: `مشتريات (${dayPurchases.length})` },
                    { key: "FINANCE", label: `خزينة ومصروف (${dayReceipts.length + dayExpenses.length})` },
                  ].map((f) => (
                    <button
                      key={f.key}
                      type="button"
                      onClick={() => setDayTypeFilter(f.key as any)}
                      aria-pressed={dayTypeFilter === f.key}
                      className={`min-h-8 whitespace-nowrap rounded-md border px-2 py-1 text-xs font-bold text-center focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#172334] ${
                        dayTypeFilter === f.key ? "bg-[#713711] text-white border-[#713711]" : "bg-gray-50 text-[#374151] border-border"
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
              </div>

              {loading
                ? <p role="status" aria-live="polite" className="text-sm font-bold text-[#374151]">جارٍ تحميل حركة اليوم...</p>
                : reportDataReady && reportDocument
                ? (
                  <div className="space-y-3">
                    {dayInvoices.length + dayPurchases.length + dayReservations.length + dayReceipts.length + dayExpenses.length === 0 && (
                      <div className="rounded-lg border border-border bg-gray-50 px-4 py-3 text-sm font-bold text-[#374151]">
                        لا توجد حركات مسجلة في هذا اليوم ({selectedDate}).
                      </div>
                    )}
                    <ReportDocument report={reportDocument} headingLevel={2} />
                  </div>
                )
                : <p role="status" aria-live="polite" className="text-sm font-bold text-[#374151]">تعذر تجهيز حركة هذا اليوم حالياً.</p>}
            </div>
          </div>
        )}

        {/* ============================================================
            TAB 2, 4, 5: PERIOD-BASED REPORTS (AUDIT / EXPENSES / EMPLOYEES)
           ============================================================ */}
        {(activeTab === "AUDIT" || activeTab === "EXPENSES" || activeTab === "EMPLOYEES") && (
          <div className="space-y-6">
            {/* Period Controls (Hidden in Print) */}
            <div className="bg-surface border border-border rounded-card p-5 space-y-4 print:hidden">
              <div className="flex flex-col items-stretch justify-between gap-3 sm:flex-row sm:flex-wrap sm:items-center">
                <div className="flex gap-2 overflow-x-auto pb-1">
                  {([
                    { k: "DAILY", label: "يومي" },
                    { k: "WEEKLY", label: "أسبوعي" },
                    { k: "MONTHLY", label: "شهري" },
                    { k: "YEARLY", label: "سنوي" },
                    { k: "CUSTOM", label: "فترة مخصصة" },
                  ] as const).map((pt) => (
                    <button
                      key={pt.k}
                      type="button"
                      onClick={() => { setPeriodType(pt.k); syncReportUrl({ period: pt.k }); }}
                      aria-pressed={periodType === pt.k}
                      className={`min-h-9 shrink-0 whitespace-nowrap rounded-md border px-3 text-xs font-extrabold focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#172334] ${
                        periodType === pt.k ? "bg-[#713711] text-white border-[#713711]" : "bg-gray-50 text-[#374151] border-border"
                      }`}
                    >
                      {pt.label}
                    </button>
                  ))}
                </div>

                <div className="grid gap-2 text-xs font-bold sm:flex sm:items-center sm:gap-3">
                  {activeTab === "AUDIT" && (
                    <select
                      aria-label="تصفية الجرد حسب المخزن"
                      value={selectedAuditWarehouseId}
                      onChange={(e) => { setSelectedAuditWarehouseId(e.target.value); syncReportUrl({ warehouse: e.target.value }); }}
                      className="h-9 rounded-md border border-border bg-white px-2.5 text-xs font-bold"
                    >
                      <option value="">كل المخازن (عرض تفصيلي لكل مخزن)</option>
                      {warehouses.map((wh) => (
                        <option key={wh.id} value={wh.id}>{wh.name_ar}</option>
                      ))}
                    </select>
                  )}
                  {activeTab === "AUDIT" && (
                    <label className="flex items-center gap-1.5 cursor-pointer">
                      <input type="checkbox" checked={pdfIncludePrices} onChange={(e) => setPdfIncludePrices(e.target.checked)} />
                      <span>إظهار الأسعار والأرباح في التقرير</span>
                    </label>
                  )}
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input type="checkbox" checked={pdfIncludeSignatures} onChange={(e) => setPdfIncludeSignatures(e.target.checked)} />
                    <span>مربع التوقيعات</span>
                  </label>
                </div>
              </div>

              {periodType === "MONTHLY" && (
                <div className="flex flex-wrap items-end gap-3 border-t border-border pt-3 text-xs">
                  <div className="flex flex-col gap-1">
                    <label htmlFor="monthly-period-picker" className="font-bold">اختر الشهر</label>
                    <input
                      id="monthly-period-picker"
                      type="month"
                      dir="ltr"
                      value={selectedMonth}
                      onChange={(e) => {
                        if (e.target.value) {
                          setSelectedMonth(e.target.value);
                          syncReportUrl({ month: e.target.value });
                        }
                      }}
                      className="h-9 rounded-md border border-border px-3 font-mono font-bold"
                    />
                  </div>
                </div>
              )}

              {periodType === "CUSTOM" && (
                <div className="flex flex-wrap items-end gap-3 border-t border-border pt-3 text-xs">
                  <div className="flex flex-col gap-1">
                    <label htmlFor="custom-period-start" className="font-bold">من تاريخ</label>
                    <input id="custom-period-start" type="date" value={customStart} onChange={(e) => { setCustomStart(e.target.value); syncReportUrl({ start: e.target.value }); }} aria-invalid={Boolean(customRangeError)} aria-describedby={customRangeError ? "custom-period-error" : undefined} className="h-9 rounded-md border border-border px-3 font-bold" />
                  </div>
                  <div className="flex flex-col gap-1">
                    <label htmlFor="custom-period-end" className="font-bold">إلى تاريخ</label>
                    <input id="custom-period-end" type="date" value={customEnd} onChange={(e) => { setCustomEnd(e.target.value); syncReportUrl({ end: e.target.value }); }} aria-invalid={Boolean(customRangeError)} aria-describedby={customRangeError ? "custom-period-error" : undefined} className="h-9 rounded-md border border-border px-3 font-bold" />
                  </div>
                  {customRangeError && <p id="custom-period-error" role="alert" className="basis-full font-bold text-rose-900">{customRangeError}</p>}
                </div>
              )}
            </div>

            {loading || loadedDataKey !== reportDataKey ? (
              <p role="status" aria-live="polite" className="text-sm font-bold text-[#374151]">جارٍ تحميل وتجهيز بيانات التقرير...</p>
            ) : reportBuildError ? (
              <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm font-bold text-rose-800">{reportBuildError}</p>
            ) : reportDataReady && reportDocument ? (
              <div className="space-y-3">
                {activeTab === "AUDIT" && auditData.lines.length === 0 && (
                  <p role="status" className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm font-bold text-amber-900">
                    لا توجد حركات أو أرصدة مخزنية مسجلة في هذه الفترة ({periodStart} إلى {periodEnd}).
                  </p>
                )}
                {activeTab === "EXPENSES" && expenses.filter((e) => e.expense_date >= periodStart && e.expense_date <= periodEnd).length === 0 && (
                  <p role="status" className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm font-bold text-amber-900">
                    لا توجد سندات مصروفات في هذه الفترة ({periodStart} إلى {periodEnd}). اختر «شهري» أو «سنوي» لعرض الفترات السابقة.
                  </p>
                )}
                {zeroReportRowCount(reportDocument.sections) > 0 && (
                  <button
                    type="button"
                    aria-pressed={showZeroRows}
                    onClick={() => setShowZeroRows((visible) => !visible)}
                    className="min-h-9 rounded-md border border-[#59697a] bg-white px-3 text-xs font-bold text-[#172334] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#172334]"
                  >
                    {showZeroRows ? "إخفاء" : "إظهار"} الصفوف غير النشطة أو الصفرية ({zeroReportRowCount(reportDocument.sections)})
                  </button>
                )}
                <ReportDocument report={reportDocument} headingLevel={2} />
              </div>
            ) : (
              <p role="status" aria-live="polite" className="text-sm font-bold text-[#374151]">لا توجد بيانات كافية لعرض التقرير لهذه الفترة.</p>
            )}

            {/* Saved Snapshots Archive List */}
            {activeTab === "AUDIT" && snapshots.length > 0 && (
              <div className="bg-surface border border-border rounded-card p-5 space-y-2 print:hidden">
                <h2 className="text-sm font-extrabold">لقطات الجرد المحفوظة سابقاً</h2>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
                  {snapshots.map((s) => (
                    <div key={s.id} className="p-3 bg-gray-50 rounded-xl border space-y-1">
                      <strong className="block">{s.snapshot_title}</strong>
                      <span className="block text-[#374151]">من <bdi dir="ltr">{s.period_start}</bdi> إلى <bdi dir="ltr">{s.period_end}</bdi></span>
                      <span className="block text-[#374151]">
                        قيمة المخزون: {formatCurrency(Number(s.summary_json?.totalStockCostValue || 0))}
                      </span>
                      <span className="block text-xs text-[#4b5563]">
                        أُنشئت: <bdi dir="ltr">{new Intl.DateTimeFormat("ar-EG-u-nu-latn", { dateStyle: "short", timeStyle: "short" }).format(new Date(s.created_at))}</bdi>
                        <span> | </span>معرّف: <bdi dir="ltr">{String(s.id).slice(0, 8)}</bdi>
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {/* ============================================================
            TAB 3: LIVE DEBT AGING
           ============================================================ */}
        {activeTab === "DEBT_AGING" && (
          reportDataReady && reportDocument
            ? (
              <div className="space-y-3">
                {customers.some((c) => Number(c.current_balance || 0) === 0) && (
                  <button
                    type="button"
                    aria-pressed={showZeroRows}
                    onClick={() => setShowZeroRows((visible) => !visible)}
                    className="min-h-9 rounded-md border border-[#59697a] bg-white px-3 text-xs font-bold text-[#172334]"
                  >
                    {showZeroRows ? "إخفاء" : "إظهار"} العملاء برصيد صفري ({customers.filter((c) => Number(c.current_balance || 0) === 0).length})
                  </button>
                )}
                <ReportDocument report={reportDocument} headingLevel={2} />
              </div>
            )
            : <p role="status" aria-live="polite" className="text-sm font-bold text-[#374151]">بيانات مديونيات العملاء غير جاهزة للعرض أو التصدير.</p>
        )}
      </div>
    </AppShell>
  );
}

export default function ReportsAndInventoryAuditPage() {
  return (
    <Suspense fallback={<AppShell title="التقارير" breadcrumb="التقارير"><p className="p-8 text-center text-xs text-muted">جارٍ تحميل التقارير...</p></AppShell>}>
      <ReportsAndInventoryAuditContent />
    </Suspense>
  );
}
