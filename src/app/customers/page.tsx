"use client";

import React, { useState } from "react";
import {
  Users,
  PlusCircle,
  Search,
  Phone,
  FileText,
  Printer,
  X,
  MessageCircle,
  GitBranch,
  Edit3,
  PowerOff,
  Trash2,
} from "lucide-react";
import { AppShell } from "@/components/layout/app-shell";
import { StatCard } from "@/components/ui/stat-card";
import { Button } from "@/components/ui/button";
import { NumericInput } from "@/components/ui/numeric-input";
import { PanelDialog } from "@/components/ui/panel-dialog";
import { formatCurrency, formatDate, roundMoney } from "@/lib/utils";
import { createClient } from "@/lib/supabase/client";
import { useInstantQuery } from "@/lib/cache/use-instant-query";
import { deleteCustomerAction, saveCustomerAction, deactivateCustomerAction } from "@/server/actions/masters";
import { buildWhatsAppUrl } from "@/lib/whatsapp";
import { formatValidPhoneForDisplay, isValidEgyptianPhone, EGYPTIAN_PHONE_ERROR_MESSAGE } from "@/lib/validation";
import { hasPermission } from "@/lib/auth/permissions";
import { useShell } from "@/components/layout/shell-context";
import { buildCustomerStatementRows, splitCustomerBalance, type CustomerStatementEntry } from "@/lib/customer-statement";

interface CustomerRow {
  id: string;
  code: string;
  name_ar: string;
  phone: string;
  national_id?: string | null;
  address?: string | null;
  current_balance: number;
  credit_balance: number;
  credit_limit: number;
  payment_terms_days: number;
  tax_id?: string | null;
  commercial_reg?: string | null;
  is_active: boolean;
  parent_customer_id?: string | null;
  sub_credit_limit: number;
  sub_period_type: "DAILY" | "MONTHLY" | "UNLIMITED";
  invoice_print_preference: "PARENT_ONLY" | "PARENT_AND_SUB";
  customer_tier: "RETAIL" | "WHOLESALE" | "SUPER_WHOLESALE" | "VIP";
}

function formatCustomerTierAr(tier: string | null | undefined): string {
  switch (tier) {
    case "WHOLESALE":
      return "جملة";
    case "SUPER_WHOLESALE":
      return "نصف جملة / جملة الجملة";
    case "VIP":
      return "VIP (خاص)";
    case "RETAIL":
    default:
      return "قطاعي";
  }
}

export default function CustomersPage() {
  const { userAccess } = useShell();
  const canManageCustomers = hasPermission(userAccess?.roleCode || "", userAccess?.permissions, "sales_create");
  const canDeactivateCustomers = hasPermission(userAccess?.roleCode || "", userAccess?.permissions, "admin_system_settings");
  const { data: customers, loading, refresh: refreshCustomers, mutate: mutateCustomers } = useInstantQuery<CustomerRow[]>({
    key: "page:customers",
    tables: ["customers", "sales_invoices", "receipts", "cash_movements"],
    initialData: [],
    fetcher: async () => {
      const supabase = createClient();
      const { data, error } = await supabase
        .from("customers")
        .select("*")
        .order("parent_customer_id", { ascending: true, nullsFirst: true })
        .order("name_ar", { ascending: true })
        .limit(500);

      if (error || !data) return [];
      return data.map((c: any) => ({
        ...c,
        current_balance: Number(c.current_balance || 0),
        credit_balance: Number(c.credit_balance || 0),
        credit_limit: Number(c.credit_limit || 0),
        sub_credit_limit: Number(c.sub_credit_limit || 0),
      }));
    },
  });
  const [searchTerm, setSearchTerm] = useState("");
  const [hierarchyFilter, setHierarchyFilter] = useState<"ALL" | "PARENTS" | "SUBS" | "EXCEEDED">("ALL");

  const [selectedStatementCustomer, setSelectedStatementCustomer] = useState<CustomerRow | null>(null);
  const [statementEntries, setStatementEntries] = useState<CustomerStatementEntry[]>([]);
  const [statementError, setStatementError] = useState("");
  const [subFilterInStatement, setSubFilterInStatement] = useState<string>("ALL");

  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [customerFormError, setCustomerFormError] = useState("");
  const [nameFieldError, setNameFieldError] = useState("");
  const [customerActionError, setCustomerActionError] = useState<{ customerId: string; message: string } | null>(null);
  const [formData, setFormData] = useState({
    code: "",
    name_ar: "",
    phone: "",
    national_id: "",
    address: "",
    credit_limit: 50000,
    payment_terms_days: 30,
    parent_customer_id: "",
    sub_credit_limit: 0,
    sub_period_type: "MONTHLY" as "DAILY" | "MONTHLY" | "UNLIMITED",
    invoice_print_preference: "PARENT_AND_SUB" as "PARENT_ONLY" | "PARENT_AND_SUB",
    customer_tier: "RETAIL" as "RETAIL" | "WHOLESALE" | "SUPER_WHOLESALE" | "VIP",
  });

  const parentAccounts = customers.filter((c) => !c.parent_customer_id);
  const getParentName = (parentId?: string | null) =>
    customers.find((p) => p.id === parentId)?.name_ar || "";

  const filteredCustomers = customers.filter((c) => {
    const q = searchTerm.toLowerCase().trim();
    const matchesSearch =
      !q ||
      c.name_ar.toLowerCase().includes(q) ||
      c.phone.includes(q) ||
      c.code.toLowerCase().includes(q) ||
      (c.national_id && c.national_id.includes(q));

    const matchesFilter =
      hierarchyFilter === "ALL" ||
      (hierarchyFilter === "PARENTS" && !c.parent_customer_id) ||
      (hierarchyFilter === "SUBS" && Boolean(c.parent_customer_id)) ||
      (hierarchyFilter === "EXCEEDED" && c.credit_limit > 0 && c.current_balance > c.credit_limit);

    return matchesSearch && matchesFilter;
  });

  const handleOpenStatement = async (customer: CustomerRow) => {
    setSelectedStatementCustomer(customer);
    setSubFilterInStatement("ALL");
    setStatementError("");
    const supabase = createClient();

    try {
      const [{ data: invs, error: invoiceError }, { data: recs, error: receiptError }, { data: returnRows, error: returnError }] = await Promise.all([
        supabase
          .from("sales_invoices")
          .select("id, invoice_number, invoice_date, total_amount, paid_amount, payment_type, sub_customer_id, sub_customer_name_snap, status")
          .eq("customer_id", customer.id)
          .in("status", ["APPROVED", "COMPLETED"]),
        supabase
          .from("receipts")
          .select("id, receipt_number, receipt_date, amount, payment_method, notes, verification_status, sales_invoice_id")
          .eq("customer_id", customer.id)
          .eq("verification_status", "APPROVED"),
        supabase
          .from("sales_returns")
          .select("id, return_number, return_date, total_refund_amount, original_invoice_id, refund_method, status, void_reason, debt_reduction_amount, credit_added_amount")
          .order("return_date", { ascending: true }),
      ]);

      if (invoiceError || receiptError || returnError) {
        throw new Error("تعذر تحميل حركة كشف حساب العميل. أعد المحاولة.");
      }

      const raw: CustomerStatementEntry[] = [];
      const invoiceById = new Map((invs || []).map((invoice: any) => [invoice.id, invoice]));
      const invoiceIdsWithReceipts = new Set(
        (recs || []).map((r: any) => r.sales_invoice_id).filter(Boolean)
      );

      (invs || []).forEach((invoice: any) => {
        const subName = invoice.sub_customer_id
          ? customers.find((x) => x.id === invoice.sub_customer_id)?.name_ar || invoice.sub_customer_name_snap || "فرعي"
          : null;
        raw.push({
          date: invoice.invoice_date,
          doc_type: "INVOICE",
          doc_number: invoice.invoice_number,
          sub_customer_id: invoice.sub_customer_id,
          sub_customer_name: subName,
          description: `فاتورة مبيعات رقم ${invoice.invoice_number}${subName ? ` (الحساب الفرعي: ${subName})` : ""}`,
          debit: Number(invoice.total_amount),
          credit: 0,
        });

        const paidAmt = Number(invoice.paid_amount || 0);
        if (paidAmt > 0 && !invoiceIdsWithReceipts.has(invoice.id)) {
          raw.push({
            date: invoice.invoice_date,
            doc_type: "RECEIPT",
            doc_number: `${invoice.invoice_number}-PAY`,
            sub_customer_id: invoice.sub_customer_id,
            sub_customer_name: subName,
            description: `تحصيل فوري لفاتورة مبيعات رقم ${invoice.invoice_number}`,
            debit: 0,
            credit: paidAmt,
          });
        }
      });

      (recs || []).forEach((receipt: any) => {
        const linkedInvoice = receipt.sales_invoice_id ? invoiceById.get(receipt.sales_invoice_id) : null;
        const subName = linkedInvoice?.sub_customer_id
          ? customers.find((x) => x.id === linkedInvoice.sub_customer_id)?.name_ar || linkedInvoice.sub_customer_name_snap || "فرعي"
          : null;
        raw.push({
          date: receipt.receipt_date,
          doc_type: "RECEIPT",
          doc_number: receipt.receipt_number,
          sub_customer_id: linkedInvoice?.sub_customer_id || null,
          sub_customer_name: subName,
          description: `سند قبض ${receipt.receipt_number}${receipt.notes ? ` - ${receipt.notes}` : ""}`,
          debit: 0,
          credit: Number(receipt.amount),
        });
      });

      (returnRows || []).forEach((returnRow: any) => {
        const invoice = invoiceById.get(returnRow.original_invoice_id);
        if (!invoice) return;
        const isVoided = returnRow.status === "VOIDED";
        const affectsCustomerBalance = returnRow.refund_method === "CREDIT";
        const creditAdded = Number(returnRow.credit_added_amount || 0);
        const subName = invoice.sub_customer_id
          ? customers.find((x) => x.id === invoice.sub_customer_id)?.name_ar || invoice.sub_customer_name_snap || "فرعي"
          : null;
        raw.push({
          date: returnRow.return_date,
          doc_type: "RETURN",
          doc_number: returnRow.return_number,
          sub_customer_id: invoice.sub_customer_id,
          sub_customer_name: subName,
          description: `${isVoided ? "مرتجع ملغي" : creditAdded > 0 ? "مرتجع مبيعات (إضافة رصيد دائن)" : "مرتجع مبيعات (تسوية مديونية)"} ${returnRow.return_number} عن فاتورة ${invoice.invoice_number}${subName ? ` (الحساب الفرعي: ${subName})` : ""}${isVoided ? ` · سبب الإلغاء: ${returnRow.void_reason || "-"}` : ""}`,
          debit: 0,
          credit: affectsCustomerBalance ? Number(returnRow.total_refund_amount) : 0,
        });
        if (isVoided && affectsCustomerBalance) {
          raw.push({
            date: returnRow.return_date,
            doc_type: "RETURN",
            doc_number: `${returnRow.return_number}-REV`,
            sub_customer_id: invoice.sub_customer_id,
            description: `عكس المرتجع الملغي ${returnRow.return_number}`,
            debit: Number(returnRow.total_refund_amount),
            credit: 0,
          });
        }
      });

      raw.sort((a, b) => a.date.localeCompare(b.date));
      setStatementEntries(raw);
    } catch (error) {
      setStatementEntries([]);
      setStatementError(error instanceof Error ? error.message : "تعذر تحميل حركة كشف حساب العميل.");
    }
  };

  const openEditModal = (c: CustomerRow) => {
    setEditingId(c.id);
    setCustomerFormError("");
    setNameFieldError("");
    setFormData({
      code: c.code,
      name_ar: c.name_ar,
      phone: c.phone,
      national_id: c.national_id || "",
      address: c.address || "",
      credit_limit: c.credit_limit,
      payment_terms_days: c.payment_terms_days || 30,
      parent_customer_id: c.parent_customer_id || "",
      sub_credit_limit: c.sub_credit_limit || 0,
      sub_period_type: c.sub_period_type || "MONTHLY",
      invoice_print_preference: c.invoice_print_preference || "PARENT_AND_SUB",
      customer_tier: c.customer_tier || "RETAIL",
    });
    setIsAddModalOpen(true);
  };

  const handleSaveCustomer = async (e: React.FormEvent) => {
    e.preventDefault();
    setCustomerFormError("");
    setNameFieldError("");
    if (!formData.name_ar.trim()) {
      setNameFieldError("اسم العميل مطلوب ولا يمكن تركه فارغًا.");
      return;
    }
    if (!isValidEgyptianPhone(formData.phone)) {
      setCustomerFormError(EGYPTIAN_PHONE_ERROR_MESSAGE);
      return;
    }
    if (Number(formData.credit_limit) < 0 || Number(formData.sub_credit_limit) < 0) {
      setCustomerFormError("حد الائتمان أو سقف السحب لا يمكن أن يكون قيمة سالبة.");
      return;
    }
    const targetId = editingId;
    const draft = { ...formData };
    const optimisticRow: CustomerRow = {
      id: targetId || `temp-${Date.now()}`,
      code: targetId ? draft.code : "جديد",
      name_ar: draft.name_ar,
      phone: draft.phone,
      national_id: draft.national_id || null,
      address: draft.address || null,
      current_balance: targetId ? customers.find((c) => c.id === targetId)?.current_balance ?? 0 : 0,
      credit_balance: targetId ? customers.find((c) => c.id === targetId)?.credit_balance ?? 0 : 0,
      credit_limit: Number(draft.credit_limit || 0),
      payment_terms_days: Number(draft.payment_terms_days || 0),
      is_active: true,
      parent_customer_id: draft.parent_customer_id || null,
      sub_credit_limit: Number(draft.sub_credit_limit || 0),
      sub_period_type: draft.sub_period_type,
      invoice_print_preference: draft.invoice_print_preference,
      customer_tier: draft.customer_tier,
    };

    try {
      const result = await saveCustomerAction({
        id: targetId || undefined,
        code: targetId ? draft.code : undefined,
        name_ar: draft.name_ar,
        phone: draft.phone,
        national_id: draft.national_id || null,
        address: draft.address || null,
        credit_limit: Number(draft.credit_limit || 0),
        payment_terms_days: Number(draft.payment_terms_days || 0),
        parent_customer_id: draft.parent_customer_id || null,
        sub_credit_limit: Number(draft.sub_credit_limit || 0),
        sub_period_type: draft.sub_period_type,
        invoice_print_preference: draft.invoice_print_preference,
        customer_tier: draft.customer_tier,
        is_active: true,
      });
      if (!result.success) {
        if (result.error.includes("اسم العميل")) {
          setNameFieldError(result.error);
        } else {
          setCustomerFormError(result.error);
        }
        return;
      }

      setIsAddModalOpen(false);
      setEditingId(null);
      mutateCustomers((prev) =>
        targetId
          ? prev.map((c) => (c.id === targetId ? { ...c, ...optimisticRow } : c))
          : [optimisticRow, ...prev]
      );
      void refreshCustomers(true);
    } catch (err: any) {
      setCustomerFormError(err instanceof Error ? err.message : "تعذر حفظ العميل.");
    }
  };

  const childSubCustomers = selectedStatementCustomer
    ? customers.filter((c) => c.parent_customer_id === selectedStatementCustomer.id)
    : [];

  const displayedStatement = statementEntries.filter(
    (entry) => subFilterInStatement === "ALL" || entry.sub_customer_id === subFilterInStatement
  );

  const statementHeaderBalance = subFilterInStatement === "ALL"
    ? Number(((selectedStatementCustomer?.current_balance ?? 0) - (selectedStatementCustomer?.credit_balance ?? 0)).toFixed(2))
    : 0;
  const statementWithRunning = buildCustomerStatementRows(displayedStatement, statementHeaderBalance);

  const totalDebt = parentAccounts.reduce((s, c) => s + Math.max(0, c.current_balance), 0);

  const handleDeactivate = async (customer: CustomerRow) => {
    if (!confirm(`إيقاف العميل ${customer.name_ar}؟`)) return;
    mutateCustomers((prev) => prev.map((row) => row.id === customer.id ? { ...row, is_active: false } : row));
    try {
      await deactivateCustomerAction(customer.id);
      void refreshCustomers(true);
      alert("تم إيقاف العميل بنجاح؛ ستبقى فواتيره السابقة محفوظة.");
    } catch (error) {
      void refreshCustomers(true);
      alert(error instanceof Error ? error.message : "تعذر إيقاف العميل.");
    }
  };

  const handleDelete = async (customer: CustomerRow) => {
    if (!confirm(`حذف العميل ${customer.name_ar}؟ إذا ارتبط بفواتير أو إيصالات سيرفض النظام الحذف.`)) return;
    setCustomerActionError(null);
    try {
      const result = await deleteCustomerAction(customer.id);
      if (!result.success) {
        setCustomerActionError({ customerId: customer.id, message: result.error });
        alert(result.error);
        return;
      }
      await refreshCustomers(true);
      alert("تم حذف العميل بنجاح.");
    } catch (error) {
      const message = error instanceof Error ? error.message : "تعذر حذف العميل.";
      setCustomerActionError({ customerId: customer.id, message });
      alert(message);
    }
  };

  const renderCustomerActions = (customer: CustomerRow) => (
    <div className="flex flex-wrap gap-2">
      <Button size="sm" variant="soft" onClick={() => handleOpenStatement(customer)} aria-label={`كشف حساب العميل ${customer.name_ar}`}>
        <FileText className="w-3.5 h-3.5" aria-hidden="true" />
        <span>كشف حساب</span>
      </Button>
      {canManageCustomers && <Button size="sm" variant="outline" onClick={() => openEditModal(customer)} aria-label={`تعديل العميل ${customer.name_ar}`}>
        <Edit3 className="w-3.5 h-3.5" aria-hidden="true" />
        <span>تعديل</span>
      </Button>}
      {customer.is_active && canDeactivateCustomers && <Button size="sm" variant="destructive" onClick={() => void handleDeactivate(customer)} aria-label={`إيقاف العميل ${customer.name_ar}`}>
        <PowerOff className="w-3.5 h-3.5" aria-hidden="true" />
        <span>إيقاف</span>
      </Button>}
      {canDeactivateCustomers && <Button size="sm" variant="destructive" onClick={() => void handleDelete(customer)} aria-label={`حذف العميل ${customer.name_ar}`}>
        <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
        <span>حذف</span>
      </Button>}
      {customerActionError?.customerId === customer.id && <p role="alert" className="basis-full text-xs font-bold text-rose-700">{customerActionError.message}</p>}
    </div>
  );

  return (
    <AppShell title="العملاء والهيكل الشجري" breadcrumb="العملاء والمقاولون">
      <div className="space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h1 className="text-xl md:text-2xl font-extrabold text-foreground flex items-center gap-2">
              <Users className="w-6 h-6 text-brand" />
              <span>إدارة العملاء والعملاء الفرعيين (الشجرة)</span>
            </h1>
            <p className="text-xs text-muted mt-1">
              ربط عملاء فرعيين/مهندسين/صنايعية تحت حساب عميل رئيسي بحيث يُخصم السحب من رصيد العميل الرئيسي
            </p>
          </div>

          {canManageCustomers && <Button
            onClick={() => {
              setEditingId(null);
              setCustomerFormError("");
              setNameFieldError("");
              setFormData({
                code: "",
                name_ar: "",
                phone: "",
                national_id: "",
                address: "",
                credit_limit: 50000,
                payment_terms_days: 30,
                parent_customer_id: "",
                sub_credit_limit: 0,
                sub_period_type: "MONTHLY",
                invoice_print_preference: "PARENT_AND_SUB",
                customer_tier: "RETAIL",
              });
              setIsAddModalOpen(true);
            }}
          >
            <PlusCircle className="w-4 h-4" />
            <span>إضافة عميل رئيسي أو فرعي</span>
          </Button>}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <StatCard title="إجمالي المديونيات عند العملاء" value={formatCurrency(totalDebt)} icon={<Users className="w-5 h-5 text-brand" />} />
          <StatCard title="العملاء الرئيسيون" value={parentAccounts.length} icon={<Users className="w-5 h-5 text-blue-600" />} />
          <StatCard title="العملاء الفرعيون التابعون" value={customers.filter((c) => c.parent_customer_id).length} icon={<GitBranch className="w-5 h-5 text-emerald-600" />} />
          <StatCard
            title="متجاوزو حد الائتمان"
            value={customers.filter((c) => c.credit_limit > 0 && c.current_balance > c.credit_limit).length}
            icon={<FileText className="w-5 h-5 text-rose-600" />}
          />
        </div>

        {/* Search & Filters */}
        <section aria-labelledby="customers-filter-heading" className="space-y-3">
          <h2 id="customers-filter-heading" className="text-sm font-extrabold text-foreground">البحث وتصفية العملاء</h2>
          <div className="flex flex-wrap items-center gap-3 justify-between">
          <div className="relative w-full min-w-0 max-w-md">
            <Search className="w-4 h-4 text-muted absolute right-3 top-2.5" />
            <input
              type="text"
              placeholder="ابحث بالاسم أو الهاتف أو الرقم القومي أو الكود..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="w-full h-9 pr-9 pl-3 bg-surface border border-border rounded-element text-xs outline-none focus:border-brand"
            />
          </div>
          <div className="flex gap-1.5 flex-wrap">
            {[
              { key: "ALL", label: "الكل" },
              { key: "PARENTS", label: "عملاء رئيسيين" },
              { key: "SUBS", label: "عملاء فرعيين (تابعون)" },
              { key: "EXCEEDED", label: "تعدوا حد الائتمان" },
            ].map((f) => (
              <button
                key={f.key}
                onClick={() => setHierarchyFilter(f.key as any)}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold border ${
                  hierarchyFilter === f.key ? "bg-brand-soft border-brand text-brand-dark" : "bg-surface border-border text-muted"
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>
          </div>
        </section>

        {/* Table */}
        <section aria-labelledby="customers-list-heading" className="space-y-3">
          <h2 id="customers-list-heading" className="text-sm font-extrabold text-foreground">قائمة العملاء</h2>
          <div className="space-y-3 md:hidden">
            {loading ? (
              <p className="rounded-card border border-border bg-surface p-8 text-center text-muted">جاري تحميل العملاء...</p>
            ) : filteredCustomers.length === 0 ? (
              <p className="rounded-card border border-border bg-surface p-8 text-center text-muted">لا يوجد عملاء مطابقون للبحث</p>
            ) : filteredCustomers.map((customer) => {
              const subCount = customers.filter((row) => row.parent_customer_id === customer.id).length;
              return (
                <article key={customer.id} className="min-w-0 rounded-card border border-border bg-surface p-4 shadow-card">
                  <div className="flex min-w-0 items-start justify-between gap-3">
                    <div className="min-w-0">
                      <h3 className="break-words text-sm font-extrabold text-foreground">{customer.name_ar}</h3>
                      <p className="mt-1 break-words text-[11px] text-muted">{customer.code} · {formatCustomerTierAr(customer.customer_tier)}</p>
                    </div>
                    {subCount > 0 && <span className="shrink-0 rounded bg-blue-50 px-2 py-1 text-[10px] font-bold text-blue-700">{subCount} فرعي</span>}
                  </div>
                  <dl className="mt-3 grid grid-cols-1 gap-2 border-t border-border pt-3 text-xs">
                    <div>
                      <dt className="text-[10px] text-muted">الهاتف / الرقم القومي</dt>
                      <dd className="mt-0.5 break-words font-semibold">{formatValidPhoneForDisplay(customer.phone) || <span className="text-rose-700">رقم هاتف غير صالح</span>}{customer.national_id ? ` · ${customer.national_id}` : ""}</dd>
                    </div>
                    <div>
                      <dt className="text-[10px] text-muted">الحساب الأب</dt>
                      <dd className="mt-0.5 break-words font-semibold">{customer.parent_customer_id ? getParentName(customer.parent_customer_id) : "حساب رئيسي مستقل"}</dd>
                    </div>
                    <div className="grid grid-cols-2 gap-3 border-t border-border pt-2">
                      <div className="min-w-0">
                        <dt className="text-[10px] text-muted">المديونية / الرصيد</dt>
                        <dd className="mt-0.5 break-words font-extrabold">
                          {customer.parent_customer_id ? (
                            <span className="text-brand">يُرحّل على الأب</span>
                          ) : (() => {
                            const split = splitCustomerBalance(customer.current_balance, customer.credit_balance);
                            if (split.debtorAmount > 0 && split.creditAdvanceAmount > 0) {
                              return (
                                <div className="space-y-1">
                                  <span className="block text-brand">مدين: {formatCurrency(split.debtorAmount)}</span>
                                  <span className="inline-block rounded bg-emerald-50 px-2 py-0.5 text-[11px] font-extrabold text-emerald-700">
                                    دائن: {formatCurrency(split.creditAdvanceAmount)}
                                  </span>
                                </div>
                              );
                            }
                            if (split.creditAdvanceAmount > 0) {
                              return (
                                <span className="inline-block rounded bg-emerald-50 px-2 py-0.5 text-[11px] font-extrabold text-emerald-700">
                                  رصيد دائن / دفعة مقدمة: {formatCurrency(split.creditAdvanceAmount)}
                                </span>
                              );
                            }
                            return <span className="text-brand">{formatCurrency(split.debtorAmount)}</span>;
                          })()}
                        </dd>
                      </div>
                      <div className="min-w-0">
                        <dt className="text-[10px] text-muted">الحد الائتماني</dt>
                        <dd className="mt-0.5 break-words font-extrabold">{customer.parent_customer_id
                          ? customer.sub_credit_limit > 0
                            ? `سقف ${customer.sub_period_type === "DAILY" ? "يومي" : "شهري"}: ${formatCurrency(customer.sub_credit_limit)}`
                            : "مفتوح تحت حد الأب"
                          : formatCurrency(customer.credit_limit)}</dd>
                      </div>
                    </div>
                  </dl>
                  <div className="mt-4 border-t border-border pt-3">
                    {renderCustomerActions(customer)}
                  </div>
                </article>
              );
            })}
          </div>
          <div role="region" aria-label="قائمة العملاء" tabIndex={0} className="hidden rounded-card border border-border bg-surface shadow-card focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand md:block md:overflow-x-auto">
          <table className="w-full min-w-[760px] text-right text-xs">
            <thead className="bg-[#f8fafc] border-b border-border text-muted">
              <tr>
                <th className="p-3.5 font-extrabold">العميل والنوع</th>
                <th className="p-3.5 font-extrabold">الهاتف / القومي</th>
                <th className="p-3.5 font-extrabold">التبعية (الحساب الأب)</th>
                <th className="p-3.5 font-extrabold">الرصيد الحالي</th>
                <th className="p-3.5 font-extrabold">الحد الأقصى / سقف الفرعي</th>
                <th className="p-3.5 text-center font-extrabold">إجراءات</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/70">
              {loading ? (
                <tr><td colSpan={6} className="p-8 text-center text-muted">جاري تحميل العملاء...</td></tr>
              ) : filteredCustomers.map((c) => {
                const subCount = customers.filter((x) => x.parent_customer_id === c.id).length;
                return (
                  <tr key={c.id} className="hover:bg-[#fafbfd]">
                    <td className="p-3.5 font-bold">
                      <div className="flex items-center gap-2">
                        {c.parent_customer_id && <GitBranch className="w-3.5 h-3.5 text-brand" />}
                        <span>{c.name_ar}</span>
                        {subCount > 0 && (
                          <span className="text-[10px] bg-blue-50 text-blue-700 px-1.5 py-0.5 rounded font-bold">
                            تحته {subCount} فرعي
                          </span>
                        )}
                      </div>
                      <span className="text-[10px] text-muted">{c.code} | فئة: {formatCustomerTierAr(c.customer_tier)}</span>
                    </td>
                    <td className="p-3.5">
                      <div className="flex items-center gap-1"><Phone className="w-3 h-3 text-muted" /> {formatValidPhoneForDisplay(c.phone) || <span className="text-rose-700">رقم غير صالح</span>}</div>
                      {c.national_id && <span className="text-[10px] text-muted">{c.national_id}</span>}
                    </td>
                    <td className="p-3.5">
                      {c.parent_customer_id ? (
                        <span className="px-2 py-1 bg-orange-50 text-orange-800 border border-orange-200 rounded-md font-bold text-[11px]">
                          يتبع: {getParentName(c.parent_customer_id)}
                        </span>
                      ) : (
                        <span className="text-muted">حساب رئيسي مستقل</span>
                      )}
                    </td>
                    <td className="p-3.5 font-black">
                      {c.parent_customer_id ? (
                        <span className="text-brand">يُرحّل على الأب</span>
                      ) : (() => {
                        const split = splitCustomerBalance(c.current_balance, c.credit_balance);
                        if (split.debtorAmount > 0 && split.creditAdvanceAmount > 0) {
                          return (
                            <div className="space-y-1">
                              <span className="block text-brand">مديونية: {formatCurrency(split.debtorAmount)}</span>
                              <span className="inline-block rounded-md border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-extrabold text-emerald-800">
                                رصيد دائن: {formatCurrency(split.creditAdvanceAmount)}
                              </span>
                            </div>
                          );
                        }
                        if (split.creditAdvanceAmount > 0) {
                          return (
                            <div className="space-y-0.5">
                              <span className="text-gray-400 block text-[10px]">مديونية: {formatCurrency(0)}</span>
                              <span className="inline-block rounded-md border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-extrabold text-emerald-800">
                                رصيد دائن / دفعة مقدمة: {formatCurrency(split.creditAdvanceAmount)}
                              </span>
                            </div>
                          );
                        }
                        return <span className="text-brand">{formatCurrency(split.debtorAmount)}</span>;
                      })()}
                    </td>
                    <td className="p-3.5">
                      {c.parent_customer_id
                        ? c.sub_credit_limit > 0
                          ? `سقف ${c.sub_period_type === "DAILY" ? "يومي" : "شهري"}: ${formatCurrency(c.sub_credit_limit)}`
                          : "مفتوح تحت حد الأب"
                        : formatCurrency(c.credit_limit)}
                    </td>
                    <td className="p-3.5">
                      <div className="flex items-center justify-center gap-1.5">
                        <Button size="sm" variant="soft" onClick={() => handleOpenStatement(c)} aria-label={`كشف حساب العميل ${c.name_ar}`}>
                          <FileText className="w-3.5 h-3.5" />
                          <span>كشف حساب</span>
                        </Button>
                        {canManageCustomers && <Button size="sm" variant="outline" onClick={() => openEditModal(c)} aria-label={`تعديل العميل ${c.name_ar}`}>
                          <Edit3 className="w-3.5 h-3.5" />
                        </Button>}
                        {c.is_active && canDeactivateCustomers && (
                          <Button
                            size="sm"
                            variant="destructive"
                            aria-label={`إيقاف العميل ${c.name_ar}`}
                            onClick={async () => {
                              if (confirm(`إيقاف العميل ${c.name_ar}؟`)) {
                                mutateCustomers((prev) =>
                                  prev.map((row) => (row.id === c.id ? { ...row, is_active: false } : row))
                                );
                                try {
                                  await deactivateCustomerAction(c.id);
                                  void refreshCustomers(true);
                                  alert("تم إيقاف العميل بنجاح؛ ستبقى فواتيره السابقة محفوظة.");
                                } catch (err: any) {
                                  void refreshCustomers(true);
                                  alert(err.message);
                                }
                              }
                            }}
                          >
                            <PowerOff className="w-3.5 h-3.5" />
                          </Button>
                        )}
                        {canDeactivateCustomers && (
                          <Button
                            size="sm"
                            variant="destructive"
                            title="حذف العميل إذا لم يرتبط بحركات مالية"
                            aria-label={`حذف العميل ${c.name_ar}`}
                            onClick={async () => {
                              if (!confirm(`حذف العميل ${c.name_ar}؟ إذا ارتبط بفواتير أو إيصالات سيرفض النظام الحذف.`)) return;
                              setCustomerActionError(null);
                              try {
                                const result = await deleteCustomerAction(c.id);
                                if (!result.success) {
                                  setCustomerActionError({ customerId: c.id, message: result.error });
                                  alert(result.error);
                                  return;
                                }
                                await refreshCustomers(true);
                                alert("تم حذف العميل بنجاح.");
                              } catch (error) {
                                const message = error instanceof Error ? error.message : "تعذر حذف العميل.";
                                setCustomerActionError({ customerId: c.id, message });
                                alert(message);
                              }
                            }}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </Button>
                        )}
                      </div>
                      {customerActionError?.customerId === c.id && (
                        <p role="alert" className="mt-2 text-[10px] font-bold text-rose-700">
                          {customerActionError.message}
                        </p>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          </div>
        </section>
      </div>

      {/* Add / Edit Customer Modal */}
      {isAddModalOpen && (
        <PanelDialog
          ariaLabel={editingId ? "تعديل بيانات عميل" : "إضافة عميل جديد"}
          onClose={() => setIsAddModalOpen(false)}
          panelClassName="contents"
          initialFocusSelector="#customer-name"
        >
          <form noValidate onSubmit={handleSaveCustomer} className="bg-white rounded-2xl p-6 max-w-xl w-full space-y-4 shadow-2xl max-h-[90vh] overflow-y-auto">
            <div className="flex justify-between items-center border-b pb-3">
              <h3 className="font-extrabold text-base">{editingId ? "تعديل بيانات عميل" : "إضافة عميل جديد (رئيسي أو فرعي)"}</h3>
              <button type="button" onClick={() => setIsAddModalOpen(false)}><X className="w-5 h-5" /></button>
            </div>
            {customerFormError && <div role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-bold text-rose-800">{customerFormError}</div>}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div>
                <label htmlFor="customer-name" className="block font-bold mb-1">اسم العميل / المقاول / المستلم *</label>
                <input
                  id="customer-name"
                  required
                  value={formData.name_ar}
                  onChange={(e) => {
                    setFormData({ ...formData, name_ar: e.target.value });
                    setNameFieldError("");
                  }}
                  aria-invalid={Boolean(nameFieldError)}
                  aria-describedby={nameFieldError ? "customer-name-error" : undefined}
                  className={`w-full h-9 px-3 border rounded-lg ${nameFieldError ? "border-rose-500" : "border-border"}`}
                />
                {nameFieldError && <p id="customer-name-error" role="alert" className="mt-1 text-[10px] font-bold text-rose-700">{nameFieldError}</p>}
              </div>
              <div>
                <label className="block font-bold mb-1">رقم الهاتف *</label>
                <input required value={formData.phone} onChange={(e) => setFormData({ ...formData, phone: e.target.value })} className="w-full h-9 px-3 border rounded-lg" />
              </div>
              <div>
                <label className="block font-bold mb-1">الرقم القومي</label>
                <input value={formData.national_id} onChange={(e) => setFormData({ ...formData, national_id: e.target.value })} className="w-full h-9 px-3 border rounded-lg" />
              </div>
              <div>
                <label className="block font-bold mb-1">شريحة التسعير</label>
                <select value={formData.customer_tier} onChange={(e) => setFormData({ ...formData, customer_tier: e.target.value as any })} className="w-full h-9 px-3 border rounded-lg font-bold">
                  <option value="RETAIL">قطاعي (عادي)</option>
                  <option value="WHOLESALE">جملة / مقاول</option>
                  <option value="SUPER_WHOLESALE">جملة الجملة</option>
                  <option value="VIP">كبار العملاء VIP</option>
                </select>
              </div>
            </div>

            {/* Hierarchy link (Req #11) */}
            <div className="p-3.5 bg-orange-50/60 border border-orange-200 rounded-xl space-y-3 text-xs">
              <div className="font-extrabold text-orange-900 flex items-center gap-1.5">
                <GitBranch className="w-4 h-4 text-brand" />
                <span>الربط تحت حساب عميل رئيسي (اختياري)</span>
              </div>
              <div>
                <label className="block font-bold mb-1">الحساب الرئيسي (لو ده عميل فرعي بيسحب على حساب حد تاني)</label>
                <select
                  value={formData.parent_customer_id}
                  onChange={(e) => setFormData({ ...formData, parent_customer_id: e.target.value })}
                  className="w-full h-9 px-3 bg-white border rounded-lg font-bold"
                >
                  <option value="">— عميل رئيسي مستقل (له حساب وذمة مالية خاصة) —</option>
                  {parentAccounts
                    .filter((p) => p.id !== editingId)
                    .map((p) => (
                      <option key={p.id} value={p.id}>{p.name_ar} ({p.phone})</option>
                    ))}
                </select>
              </div>

              {formData.parent_customer_id ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block font-bold mb-1">سقف سحب العميل الفرعي (0 = بدون سقف)</label>
                    <NumericInput min="0" step="0.01" value={roundMoney(formData.sub_credit_limit)} onChange={(e) => setFormData({ ...formData, sub_credit_limit: roundMoney(e.target.value) })} className="w-full h-9 px-3 bg-white border rounded-lg font-bold" />
                  </div>
                  <div>
                    <label className="block font-bold mb-1">الاسم المطبوع على الفاتورة</label>
                    <select value={formData.invoice_print_preference} onChange={(e) => setFormData({ ...formData, invoice_print_preference: e.target.value as any })} className="w-full h-9 px-3 bg-white border rounded-lg font-bold">
                      <option value="PARENT_AND_SUB">العميل الرئيسي + المستلم الفرعي</option>
                      <option value="PARENT_ONLY">اسم العميل الرئيسي فقط</option>
                    </select>
                  </div>
                </div>
              ) : (
                <div>
                  <label className="block font-bold mb-1">حد الائتمان للعميل الرئيسي (ج.م)</label>
                  <NumericInput min="0" step="0.01" value={roundMoney(formData.credit_limit)} onChange={(e) => setFormData({ ...formData, credit_limit: roundMoney(e.target.value) })} className="w-full h-9 px-3 bg-white border rounded-lg font-bold" />
                </div>
              )}
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="outline" onClick={() => setIsAddModalOpen(false)}>إلغاء</Button>
              <Button type="submit">حفظ البيانات</Button>
            </div>
          </form>
        </PanelDialog>
      )}

      {/* Statement Modal */}
      {selectedStatementCustomer && (
        <PanelDialog
          ariaLabel={`كشف حساب ${selectedStatementCustomer.name_ar}`}
          onClose={() => setSelectedStatementCustomer(null)}
          panelClassName="contents"
        >
          <div className="bg-white rounded-2xl p-6 max-w-3xl w-full max-h-[90vh] overflow-y-auto space-y-4 shadow-2xl">
            <div className="flex justify-between items-start border-b pb-3">
              <div>
                <h3 className="font-extrabold text-base">كشف حساب: {selectedStatementCustomer.name_ar}</h3>
                <p className="text-xs text-muted">
                  {(() => {
                    const s = splitCustomerBalance(selectedStatementCustomer.current_balance, selectedStatementCustomer.credit_balance);
                    if (s.debtorAmount > 0 && s.creditAdvanceAmount > 0) {
                      return (
                        <span className="flex flex-wrap gap-3">
                          <span>المديونية المستحقة: <strong>{formatCurrency(s.debtorAmount)}</strong></span>
                          <span className="font-extrabold text-emerald-700">رصيد دائن للعميل: {formatCurrency(s.creditAdvanceAmount)}</span>
                        </span>
                      );
                    }
                    return s.creditAdvanceAmount > 0
                      ? <span className="font-extrabold text-emerald-700">رصيد دائن / دفعة مقدمة للعميل: {formatCurrency(s.creditAdvanceAmount)}</span>
                      : <span>المديونية المستحقة: <strong>{formatCurrency(s.debtorAmount)}</strong></span>;
                  })()}
                </p>
              </div>
              <div className="flex gap-2">
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => {
                    const msg = `كشف حساب ${selectedStatementCustomer.name_ar}\nالرصيد المستحق حالياً: ${formatCurrency(selectedStatementCustomer.current_balance)}`;
                    window.open(buildWhatsAppUrl(selectedStatementCustomer.phone, msg), "_blank");
                  }}
                >
                  <MessageCircle className="w-3.5 h-3.5 text-emerald-600" />
                  <span>واتساب</span>
                </Button>
                <Button size="sm" variant="outline" onClick={() => window.print()}>
                  <Printer className="w-3.5 h-3.5" />
                </Button>
                <button type="button" aria-label="إغلاق" onClick={() => setSelectedStatementCustomer(null)}><X className="w-5 h-5" /></button>
              </div>
            </div>

            {statementError && <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-bold text-rose-800">{statementError}</p>}

            {childSubCustomers.length > 0 && (
              <div className="flex items-center gap-2 text-xs bg-gray-50 p-2.5 rounded-xl border">
                <span className="font-bold">فلترة حسب العميل الفرعي المسحوب باسمه:</span>
                <select value={subFilterInStatement} onChange={(e) => setSubFilterInStatement(e.target.value)} className="h-8 px-2 bg-white border rounded font-bold">
                  <option value="ALL">كشف مجمع (الرئيسي وكل الفرعيين)</option>
                  {childSubCustomers.map((sc) => (
                    <option key={sc.id} value={sc.id}>{sc.name_ar}</option>
                  ))}
                </select>
              </div>
            )}

            <div className="space-y-2 md:hidden">
              {statementWithRunning.length === 0 ? (
                <p className="rounded-lg border p-6 text-center text-muted">لا توجد حركات مسجلة</p>
              ) : statementWithRunning.map((row, idx) => (
                <article key={idx} className="rounded-lg border bg-gray-50 p-3 text-xs">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="font-bold break-words">{row.description}</p>
                      <p className="mt-1 text-muted">{row.doc_type === "OPENING" ? "رصيد افتتاحي" : formatDate(row.date)}</p>
                    </div>
                    <strong className="shrink-0 text-sm">{formatCurrency(row.balance)}</strong>
                  </div>
                  <div className="mt-3 grid grid-cols-2 gap-2 border-t pt-2">
                    <span>عليه: <strong className="text-rose-700">{row.debit > 0 ? formatCurrency(row.debit) : "-"}</strong></span>
                    <span>سدد: <strong className="text-emerald-700">{row.credit > 0 ? formatCurrency(row.credit) : "-"}</strong></span>
                  </div>
                </article>
              ))}
            </div>
            <div role="region" aria-label="جدول كشف حساب العميل" tabIndex={0} className="hidden overflow-x-auto focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand md:block">
              <table className="w-full min-w-[620px] text-right text-xs border">
                <thead className="bg-gray-100">
                  <tr>
                    <th className="p-2">التاريخ</th>
                    <th className="p-2">المستند والبيان</th>
                    <th className="p-2">الحساب الفرعي</th>
                    <th className="p-2 text-center">عليه (مدين)</th>
                    <th className="p-2 text-center">سدد (دائن)</th>
                    <th className="p-2 text-end">الرصيد التراكمي</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {statementWithRunning.length === 0 ? (
                    <tr><td colSpan={6} className="p-6 text-center text-muted">لا توجد حركات مسجلة</td></tr>
                  ) : statementWithRunning.map((row, idx) => (
                    <tr key={idx}>
                      <td className="p-2">{row.doc_type === "OPENING" ? "-" : formatDate(row.date)}</td>
                      <td className="p-2 font-bold">{row.description}</td>
                      <td className="p-2 text-brand-dark font-bold">{row.sub_customer_name || (row.sub_customer_id ? customers.find((x) => x.id === row.sub_customer_id)?.name_ar : "") || "الحساب الرئيسي"}</td>
                      <td className="p-2 text-center text-rose-600 font-bold">{row.debit > 0 ? formatCurrency(row.debit) : "-"}</td>
                      <td className="p-2 text-center text-emerald-700 font-bold">{row.credit > 0 ? formatCurrency(row.credit) : "-"}</td>
                      <td className="p-2 text-end font-black">
                        {row.balance < 0
                          ? <span className="text-emerald-700">دائن {formatCurrency(Math.abs(row.balance))}</span>
                          : row.balance > 0
                            ? <span className="text-rose-700">مدين {formatCurrency(row.balance)}</span>
                            : <span className="text-gray-600">متوازن {formatCurrency(0)}</span>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </PanelDialog>
      )}
    </AppShell>
  );
}
