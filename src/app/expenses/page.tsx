"use client";

import React, { useState } from "react";
import {
  CreditCard,
  PlusCircle,
  Search,
  Filter,
  Wallet,
  Paperclip,
  CheckCircle2,
  AlertCircle,
  Wrench,
  Zap,
  Building,
  Coffee,
  UserCheck,
  X,
  ShieldCheck,
  Eye,
  Ban,
} from "lucide-react";
import { AppShell } from "@/components/layout/app-shell";
import { StatCard } from "@/components/ui/stat-card";
import { Button } from "@/components/ui/button";
import { NumericInput } from "@/components/ui/numeric-input";
import { formatCurrency, formatDate, roundMoney } from "@/lib/utils";
import { createClient } from "@/lib/supabase/client";
import { useInstantQuery } from "@/lib/cache/use-instant-query";
import { cancelExpenseAction, createExpenseAction } from "@/server/actions/finance";

interface ExpenseRow {
  id: string;
  expense_number: string;
  expense_date: string;
  category: "RENT" | "UTILITIES" | "MAINTENANCE" | "SALARIES" | "BUFFET" | "GENERAL";
  category_label_ar: string;
  amount: number;
  cashbox_name: string;
  paid_to: string;
  notes: string;
  receipt_image_url?: string;
  created_by_name: string;
  status?: "ACTIVE" | "CANCELLED";
  cancelled_at?: string | null;
  cancellation_reason?: string | null;
}

const EXPENSE_LABELS: Record<string, string> = {
  RENT: "إيجار مخازن ومقرات",
  UTILITIES: "كهرباء ومياه ومرافق",
  MAINTENANCE: "صيانة شاحنات ومعدات",
  SALARIES: "رواتب وعمالة",
  BUFFET: "بوفيه وضيافة",
  GENERAL: "مصروفات عامة",
};

interface ExpensesPageData {
  expenses: ExpenseRow[];
  cashboxes: Array<{ id: string; name_ar: string; current_balance: number }>;
  branchId: string;
}

export default function ExpensesPage() {
  const [saving, setSaving] = useState(false);
  const [searchTerm, setSearchTerm] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("ALL");
  const [periodFilter, setPeriodFilter] = useState<"THIS_MONTH" | "THIS_YEAR" | "ALL" | "MONTH">("THIS_MONTH");
  const [selectedMonth, setSelectedMonth] = useState(() => new Date().toISOString().slice(0, 7));
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [attachmentFile, setAttachmentFile] = useState<File | null>(null);
  const [detailExpense, setDetailExpense] = useState<ExpenseRow | null>(null);
  const [cancelExpense, setCancelExpense] = useState<ExpenseRow | null>(null);
  const [cancelReason, setCancelReason] = useState("");

  // Form state
  const [formData, setFormData] = useState({
    category: "MAINTENANCE" as ExpenseRow["category"],
    amount: 0,
    cashbox_id: "",
    paid_to: "",
    notes: "",
  });

  const { data, loading, refresh, mutate } = useInstantQuery<ExpensesPageData>({
    key: "page:expenses",
    tables: ["expenses", "cash_movements", "cashboxes"],
    shouldRefresh: () => !isModalOpen && !saving,
    initialData: { expenses: [], cashboxes: [], branchId: "" },
    fetcher: async () => {
      const supabase = createClient();
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return { expenses: [], cashboxes: [], branchId: "" };

      const { data: profile } = await supabase.from("profiles").select("organization_id,branch_id").eq("id", user.id).single();
      if (!profile) return { expenses: [], cashboxes: [], branchId: "" };

      const [expenseResult, cashboxResult, profileResult] = await Promise.all([
        supabase.from("expenses").select("*").eq("organization_id", profile.organization_id).order("expense_date", { ascending: false }),
        supabase.from("cashboxes").select("id,name_ar,current_balance").eq("organization_id", profile.organization_id).eq("is_active", true).order("name_ar"),
        supabase.from("profiles").select("id,full_name").eq("organization_id", profile.organization_id),
      ]);
      const error = expenseResult.error || cashboxResult.error || profileResult.error;
      if (error) console.error("Failed to load expenses", error);
      const cashboxNames = new Map((cashboxResult.data || []).map((cashbox) => [cashbox.id, cashbox.name_ar]));
      const userNames = new Map((profileResult.data || []).map((profileRow) => [profileRow.id, profileRow.full_name]));

      return {
        branchId: profile.branch_id || "",
        expenses: (expenseResult.data || []).map((expense) => ({
          id: expense.id,
          expense_number: `EXP-${expense.id.slice(0, 8).toUpperCase()}`,
          expense_date: expense.expense_date,
          category: expense.category,
          category_label_ar: EXPENSE_LABELS[expense.category] || expense.category,
          amount: Number(expense.amount),
          cashbox_name: cashboxNames.get(expense.cashbox_id) || "خزينة غير مسجلة",
          paid_to: expense.paid_to || "-",
          notes: expense.notes || "",
          receipt_image_url: expense.receipt_image_url || undefined,
          created_by_name: userNames.get(expense.created_by) || "-",
          status: expense.status || "ACTIVE",
          cancelled_at: expense.cancelled_at || null,
          cancellation_reason: expense.cancellation_reason || null,
        })),
        cashboxes: (cashboxResult.data || []).map((cashbox) => ({ ...cashbox, current_balance: Number(cashbox.current_balance) })),
      };
    },
  });

  const { expenses, cashboxes, branchId } = data;

  const currentYm = new Date().toISOString().slice(0, 7);
  const currentYear = currentYm.slice(0, 4);
  const matchesPeriod = (dateStr: string) => {
    if (periodFilter === "ALL") return true;
    if (periodFilter === "THIS_MONTH") return String(dateStr || "").startsWith(currentYm);
    if (periodFilter === "THIS_YEAR") return String(dateStr || "").startsWith(currentYear);
    if (periodFilter === "MONTH") return String(dateStr || "").startsWith(selectedMonth);
    return true;
  };
  const periodLabel =
    periodFilter === "ALL"
      ? "كل الفترات"
      : periodFilter === "THIS_MONTH"
      ? `شهر ${currentYm}`
      : periodFilter === "THIS_YEAR"
      ? `عام ${currentYear}`
      : `شهر ${selectedMonth}`;

  const periodExpenses = expenses.filter((e) => matchesPeriod(e.expense_date));
  const filteredExpenses = periodExpenses.filter((e) => {
    const matchesSearch =
      e.expense_number.toLowerCase().includes(searchTerm.toLowerCase()) ||
      e.paid_to.includes(searchTerm) ||
      e.notes.includes(searchTerm);
    const matchesCat = categoryFilter === "ALL" || e.category === categoryFilter;
    return matchesSearch && matchesCat;
  });

  const activeExpenses = periodExpenses.filter((e) => e.status !== "CANCELLED");
  const totalExpenses = activeExpenses.reduce((sum, e) => sum + e.amount, 0);
  const maintenanceTotal = activeExpenses.filter((e) => e.category === "MAINTENANCE").reduce((sum, e) => sum + e.amount, 0);
  const utilitiesTotal = activeExpenses.filter((e) => e.category === "UTILITIES").reduce((sum, e) => sum + e.amount, 0);
  const rentTotal = activeExpenses.filter((e) => e.category === "RENT").reduce((sum, e) => sum + e.amount, 0);
  const salariesTotal = activeExpenses.filter((e) => e.category === "SALARIES").reduce((sum, e) => sum + e.amount, 0);
  const buffetTotal = activeExpenses.filter((e) => e.category === "BUFFET").reduce((sum, e) => sum + e.amount, 0);
  const generalTotal = activeExpenses.filter((e) => e.category === "GENERAL").reduce((sum, e) => sum + e.amount, 0);

  const handleCancelExpense = async () => {
    if (!cancelExpense) return;
    if (cancelReason.trim().length < 3) {
      alert("اكتب سبب إلغاء المصروف قبل المتابعة");
      return;
    }
    setSaving(true);
    try {
      const res = await cancelExpenseAction(cancelExpense.id, cancelReason);
      if (!res.success) {
        alert(res.message);
        return;
      }
      setCancelExpense(null);
      setCancelReason("");
      void refresh(true);
    } catch (error) {
      alert(error instanceof Error ? error.message : "تعذر إلغاء المصروف");
      void refresh(true);
    } finally {
      setSaving(false);
    }
  };

  const openAttachment = async (path: string) => {
    const supabase = createClient();
    const { data, error } = await supabase.storage.from("erp-documents").createSignedUrl(path, 300);
    if (error || !data?.signedUrl) {
      alert("تعذر فتح المرفق. تحقق من صلاحية الوصول.");
      return;
    }
    window.open(data.signedUrl, "_blank", "noopener,noreferrer");
  };

  const handleCreateExpense = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const nativeData = new FormData(e.currentTarget);
    const submitted = {
      category: String(nativeData.get("category") || formData.category) as ExpenseRow["category"],
      amount: Number(nativeData.get("amount") || formData.amount),
      cashbox_id: String(nativeData.get("cashbox_id") || formData.cashbox_id),
      paid_to: String(nativeData.get("paid_to") || formData.paid_to),
      notes: String(nativeData.get("notes") || formData.notes),
    };
    if (!submitted.paid_to || submitted.amount <= 0) {
      alert("برجاء إدخال المبلغ واسم المستفيد");
      return;
    }

    if (!branchId || !submitted.cashbox_id) {
      alert("لا يوجد فرع أو خزينة فعلية مرتبطة بحسابك");
      return;
    }
    const chosenBox = cashboxes.find((c) => c.id === submitted.cashbox_id);
    if (!chosenBox || Number(chosenBox.current_balance) <= 0 || Number(submitted.amount) > Number(chosenBox.current_balance)) {
      alert(`رصيد "${chosenBox?.name_ar || "الخزينة"}" المتاح (${formatCurrency(Number(chosenBox?.current_balance || 0))}) لا يكفي لصرف مبلغ ${formatCurrency(Number(submitted.amount))}.`);
      return;
    }
    const draft = { ...submitted };
    const today = new Date().toISOString().slice(0, 10);
    const cashboxName = cashboxes.find((c) => c.id === draft.cashbox_id)?.name_ar || "خزينة";

    // Optimistic update: close modal and add expense immediately
    setIsModalOpen(false);
    setFormData({ category: "MAINTENANCE", amount: 0, cashbox_id: "", paid_to: "", notes: "" });
    mutate((prev) => ({
      ...prev,
      expenses: [
        {
          id: `temp-${Date.now()}`,
          expense_number: "جديد",
          expense_date: today,
          category: draft.category,
          category_label_ar: EXPENSE_LABELS[draft.category] || draft.category,
          amount: Number(draft.amount),
          cashbox_name: cashboxName,
          paid_to: draft.paid_to,
          notes: draft.notes,
          created_by_name: "أنت",
        },
        ...prev.expenses,
      ],
      cashboxes: prev.cashboxes.map((c) =>
        c.id === draft.cashbox_id
          ? { ...c, current_balance: c.current_balance - Number(draft.amount) }
          : c
      ),
    }));

    setSaving(true);
    try {
      let receiptImageUrl: string | null = null;
      if (attachmentFile) {
        const supabase = createClient();
        const { data: { user } } = await supabase.auth.getUser();
        if (!user) throw new Error("يجب تسجيل الدخول لإرفاق المرفقات");
        const { data: profile } = await supabase.from("profiles").select("organization_id").eq("id", user.id).single();
        if (!profile) throw new Error("تعذر تحديد المؤسسة الخاصة بالمرفق");
        const safeName = attachmentFile.name.replace(/[^a-zA-Z0-9._-]/g, "-");
        const path = `${profile.organization_id}/expenses/${today}-${Date.now()}-${safeName}`;
        const { error: uploadError } = await supabase.storage.from("erp-documents").upload(path, attachmentFile, { upsert: false });
        if (uploadError) throw new Error(`تعذر رفع المرفق: ${uploadError.message}`);
        receiptImageUrl = path;
      }

      const result = await createExpenseAction({
        branch_id: branchId,
        cashbox_id: draft.cashbox_id,
        category: draft.category,
        amount: Number(draft.amount),
        expense_date: today,
        paid_to: draft.paid_to,
        notes: draft.notes,
        receipt_image_url: receiptImageUrl,
      });
      if (!result.success) throw new Error(result.message);
      void refresh(true);
    } catch (error) {
      void refresh(true);
      alert(error instanceof Error ? error.message : "تعذر تسجيل المصروف");
    } finally {
      setSaving(false);
      setAttachmentFile(null);
    }
  };

  return (
    <AppShell
      breadcrumbs={[
        { label: "الرئيسية", href: "/" },
        { label: "المصروفات التشغيلية" },
      ]}
    >
      <div className="space-y-6">
        {/* Header */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold text-gray-900 flex items-center gap-2">
              <CreditCard className="w-7 h-7 text-primary" />
              إدارة المصروفات التشغيلية والعمومية
            </h1>
            <p className="text-sm text-gray-500 mt-1">
              تسجيل المصروفات الإدارية، صيانة الشاحنات، الإيجارات، والمرافق مع الخصم الفوري من الخزينة
            </p>
          </div>

          <Button
            onClick={() => {
              const firstPositive = cashboxes.find((c) => c.current_balance > 0);
              setFormData((f) => ({ ...f, cashbox_id: f.cashbox_id || firstPositive?.id || "" }));
              setIsModalOpen(true);
            }}
            className="flex items-center gap-2 bg-brand hover:bg-brand-hover text-white shadow-sm"
          >
            <PlusCircle className="w-5 h-5" />
            <span>تسجيل سند مصروف جديد</span>
          </Button>
        </div>

        {/* KPIs */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <StatCard
            title={`إجمالي المصروفات التشغيلية (${periodLabel})`}
            value={formatCurrency(totalExpenses)}
            subtitle={`${activeExpenses.length} سند نشط خلال ${periodLabel}`}
            icon={CreditCard}
            color="primary"
          />
          <StatCard
            title={EXPENSE_LABELS.MAINTENANCE}
            value={formatCurrency(maintenanceTotal)}
            subtitle="إصلاحات أسطول النقل"
            icon={Wrench}
            color="warning"
          />
          <StatCard
            title={EXPENSE_LABELS.UTILITIES}
            value={formatCurrency(utilitiesTotal)}
            subtitle="إنارة وتشغيل المستودعات"
            icon={Zap}
            color="neutral"
          />
          <StatCard
            title={EXPENSE_LABELS.RENT}
            value={formatCurrency(rentTotal)}
            subtitle="أصول ومواقع مؤجرة"
            icon={Building}
            color="success"
          />
          <StatCard
            title={EXPENSE_LABELS.SALARIES}
            value={formatCurrency(salariesTotal)}
            subtitle="يوميات ورواتب عمالة"
            icon={UserCheck}
            color="neutral"
          />
          <StatCard
            title={EXPENSE_LABELS.BUFFET}
            value={formatCurrency(buffetTotal)}
            subtitle="ضيافة ومستلزمات يومية"
            icon={Coffee}
            color="neutral"
          />
          <StatCard
            title={EXPENSE_LABELS.GENERAL}
            value={formatCurrency(generalTotal)}
            subtitle="نثريات ومصروفات إدارية"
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
              placeholder="بحث برقم السند، الجهة المستفيدة، أو تفاصيل المصروف..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="w-full pr-9 pl-4 py-2 border border-gray-300 rounded-lg text-sm focus:outline-hidden focus:border-primary focus:ring-1 focus:ring-primary"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2 w-full md:w-auto">
            <select
              aria-label="تصفية المصروفات حسب الفترة"
              value={periodFilter}
              onChange={(e) => setPeriodFilter(e.target.value as any)}
              className="border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-hidden focus:border-primary bg-white font-bold"
            >
              <option value="THIS_MONTH">الشهر الحالي ({currentYm})</option>
              <option value="THIS_YEAR">العام الحالي ({currentYear})</option>
              <option value="MONTH">شهر محدد</option>
              <option value="ALL">كل الفترات (جميع السنوات)</option>
            </select>
            {periodFilter === "MONTH" && (
              <input
                type="month"
                dir="ltr"
                value={selectedMonth}
                onChange={(e) => e.target.value && setSelectedMonth(e.target.value)}
                className="border border-gray-300 rounded-lg px-2.5 py-2 text-sm font-mono font-bold bg-white"
              />
            )}
            <Filter className="w-4 h-4 text-gray-400" />
            <select
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
              className="border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-hidden focus:border-primary bg-white min-w-[170px]"
            >
              <option value="ALL">جميع بنود المصروفات</option>
              {Object.entries(EXPENSE_LABELS).map(([key, label]) => (
                <option key={key} value={key}>{label}</option>
              ))}
            </select>
          </div>
        </div>

        {/* Expenses Table */}
        <div className="bg-white rounded-xl border border-gray-200 shadow-xs overflow-hidden">
          <div className="space-y-3 p-3 md:hidden" aria-label="قائمة المصروفات على الهاتف">
            {filteredExpenses.length === 0 ? (
              <div className="py-8 text-center text-xs text-gray-500">{loading ? "جاري تحميل المصروفات..." : "لا توجد مصروفات فعلية مسجلة"}</div>
            ) : filteredExpenses.map((exp) => (
              <article key={exp.id} className="rounded-lg border border-gray-200 p-4">
                <div className="flex items-start justify-between gap-3"><div><h2 className="text-sm font-bold text-gray-900">{exp.expense_number}</h2><p className="text-[11px] text-gray-400">{exp.expense_date}</p></div><strong className="text-sm text-rose-700">{formatCurrency(exp.amount)}</strong></div>
                <dl className="mt-3 grid grid-cols-2 gap-2 text-xs"><div className="col-span-2"><dt className="text-[10px] text-gray-500">البند</dt><dd className="font-bold">{exp.category_label_ar}</dd></div><div className="col-span-2"><dt className="text-[10px] text-gray-500">المستفيد</dt><dd className="font-semibold">{exp.paid_to}</dd></div><div><dt className="text-[10px] text-gray-500">الخزينة</dt><dd>{exp.cashbox_name}</dd></div><div><dt className="text-[10px] text-gray-500">المرفق</dt><dd>{exp.receipt_image_url ? "إيصال مرفق" : "بدون مرفق"}</dd></div></dl>
                {exp.notes && <p className="mt-2 text-[11px] text-gray-500">{exp.notes}</p>}
              </article>
            ))}
          </div>
          <div className="hidden overflow-x-auto md:block">
            <table className="w-full text-right text-xs">
              <thead className="bg-gray-50 border-b border-gray-200 text-gray-600 font-semibold">
                <tr>
                  <th className="py-3 px-4">رقم السند والتاريخ</th>
                  <th className="py-3 px-4">بند وتصنيف المصروف</th>
                  <th className="py-3 px-4">المستفيد / الجهة المدفوع لها</th>
                  <th className="py-3 px-4">المبلغ المنصرف</th>
                  <th className="py-3 px-4">الخزينة المنصرف منها</th>
                  <th className="py-3 px-4">المرفقات</th>
                  <th className="py-3 px-4">المستخدم المعتمد</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {filteredExpenses.length === 0 && <tr><td colSpan={7} className="py-8 text-center text-gray-500">{loading ? "جاري تحميل المصروفات..." : "لا توجد مصروفات فعلية مسجلة"}</td></tr>}
                {filteredExpenses.map((exp) => (
                  <tr key={exp.id} className="hover:bg-gray-50/70 transition-colors">
                    <td className="py-3.5 px-4 font-mono">
                      <div className="font-bold text-gray-900 text-sm">{exp.expense_number}</div>
                      <div className="text-gray-500 text-[11px] whitespace-nowrap" dir="ltr">{exp.expense_date || "-"}</div>
                    </td>
                    <td className="py-3.5 px-4">
                      <span className="inline-block text-[11px] font-bold text-gray-800 bg-gray-100 px-2.5 py-0.5 rounded-full">
                        {exp.category_label_ar}
                      </span>
                      {exp.notes && (
                        <div className="text-gray-500 text-[11px] mt-0.5 italic line-clamp-1">
                          &quot;{exp.notes}&quot;
                        </div>
                      )}
                    </td>
                    <td className="py-3.5 px-4 font-semibold text-gray-900">
                      {exp.paid_to}
                    </td>
                    <td className="py-3.5 px-4 font-mono font-bold text-sm text-rose-700">
                      {formatCurrency(exp.amount)}
                    </td>
                    <td className="py-3.5 px-4 text-gray-700 font-medium">
                      <div className="flex items-center gap-1">
                        <Wallet className="w-3.5 h-3.5 text-gray-400" />
                        <span>{exp.cashbox_name}</span>
                      </div>
                    </td>
                    <td className="py-3.5 px-4">
                      {exp.receipt_image_url ? (
                        <button type="button" onClick={() => void openAttachment(exp.receipt_image_url!)} className="inline-flex items-center gap-1 text-[11px] font-semibold text-blue-700 bg-blue-50 px-2 py-0.5 rounded-md border border-blue-200">
                          <Paperclip className="w-3 h-3" />
                          إيصال مرفق
                        </button>
                      ) : (
                        <span className="text-gray-400 text-[11px]">بدون مرفق</span>
                      )}
                    </td>
                    <td className="py-3.5 px-4 text-gray-500 text-[11px]">
                      <div>{exp.created_by_name}</div>
                      {exp.status === "CANCELLED" && <span className="mt-1 inline-block rounded-full border border-rose-200 bg-rose-50 px-2 py-0.5 text-[10px] font-bold text-rose-700">ملغى</span>}
                      <div className="mt-2 flex gap-1">
                        <Button size="sm" variant="outline" onClick={() => setDetailExpense(exp)} aria-label={`عرض تفاصيل المصروف ${exp.expense_number}`}><Eye className="w-3.5 h-3.5" /></Button>
                        {exp.status !== "CANCELLED" && <Button size="sm" variant="outline" onClick={() => { setCancelExpense(exp); setCancelReason(""); }} aria-label={`إلغاء المصروف ${exp.expense_number}`}><Ban className="w-3.5 h-3.5 text-rose-600" /></Button>}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {detailExpense && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-lg rounded-2xl border border-gray-200 bg-white p-6 shadow-2xl">
            <div className="flex items-start justify-between border-b pb-3">
              <div><h3 className="text-base font-extrabold text-gray-900">تفاصيل المصروف</h3><p className="text-xs text-gray-500">{detailExpense.expense_number}</p></div>
              <button type="button" onClick={() => setDetailExpense(null)} aria-label="إغلاق تفاصيل المصروف"><X className="h-5 w-5" /></button>
            </div>
            <dl className="mt-4 grid grid-cols-1 gap-3 text-xs sm:grid-cols-2">
              <div><dt className="text-gray-500">التاريخ</dt><dd className="mt-1 font-bold">{formatDate(detailExpense.expense_date)}</dd></div>
              <div><dt className="text-gray-500">المبلغ</dt><dd className="mt-1 font-extrabold text-rose-700">{formatCurrency(detailExpense.amount)}</dd></div>
              <div><dt className="text-gray-500">البند</dt><dd className="mt-1 font-bold">{detailExpense.category_label_ar}</dd></div>
              <div><dt className="text-gray-500">الخزينة</dt><dd className="mt-1 font-bold">{detailExpense.cashbox_name}</dd></div>
              <div className="sm:col-span-2"><dt className="text-gray-500">المستفيد</dt><dd className="mt-1 font-bold">{detailExpense.paid_to}</dd></div>
              <div className="sm:col-span-2"><dt className="text-gray-500">البيان</dt><dd className="mt-1">{detailExpense.notes || "-"}</dd></div>
              {detailExpense.status === "CANCELLED" && <div className="sm:col-span-2 rounded-lg border border-rose-200 bg-rose-50 p-3"><dt className="text-rose-700">سبب الإلغاء</dt><dd className="mt-1 font-bold text-rose-800">{detailExpense.cancellation_reason || "-"}</dd></div>}
            </dl>
            {detailExpense.receipt_image_url && <Button type="button" variant="outline" className="mt-4" onClick={() => void openAttachment(detailExpense.receipt_image_url!)}><Paperclip className="h-4 w-4" />فتح المرفق</Button>}
          </div>
        </div>
      )}

      {cancelExpense && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-md rounded-2xl border border-gray-200 bg-white p-6 shadow-2xl">
            <h3 className="text-base font-extrabold text-gray-900">إلغاء المصروف {cancelExpense.expense_number}</h3>
            <p className="mt-1 text-xs text-gray-500">سيتم رد {formatCurrency(cancelExpense.amount)} إلى {cancelExpense.cashbox_name} وتسجيل حركة عكسية.</p>
            <label className="mt-4 block text-xs font-bold text-gray-700">سبب الإلغاء *</label>
            <textarea value={cancelReason} onChange={(event) => setCancelReason(event.target.value)} rows={3} className="mt-1 w-full rounded-lg border border-gray-300 p-2.5 text-sm" />
            <div className="mt-4 flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => setCancelExpense(null)}>تراجع</Button>
              <Button type="button" disabled={saving} onClick={() => void handleCancelExpense()}>{saving ? "جارٍ الإلغاء..." : "تأكيد الإلغاء ورد الخزينة"}</Button>
            </div>
          </div>
        </div>
      )}

      {/* New Expense Modal */}
      {isModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-xs p-4">
          <div className="bg-white rounded-2xl border border-gray-200 shadow-2xl w-full max-w-lg overflow-hidden animate-in fade-in zoom-in-95">
            <div className="flex items-center justify-between p-5 border-b border-gray-100 bg-gray-50/50">
              <div className="flex items-center gap-2">
                <CreditCard className="w-5 h-5 text-primary" />
                <h3 className="font-bold text-gray-900 text-lg">تسجيل سند صرف مصروف تشغيلي</h3>
              </div>
              <button
                onClick={() => setIsModalOpen(false)}
                className="text-gray-400 hover:text-gray-600 p-1 rounded-lg"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleCreateExpense} className="p-6 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-gray-700 mb-1">
                    بند المصروف *
                  </label>
                  <select
                    name="category"
                    value={formData.category}
                    onChange={(e) =>
                      setFormData({ ...formData, category: e.target.value as any })
                    }
                    className="w-full border border-gray-300 rounded-lg p-2.5 text-sm focus:outline-hidden focus:border-primary bg-white font-semibold"
                  >
                    {Object.entries(EXPENSE_LABELS).map(([key, label]) => (
                      <option key={key} value={key}>{label}</option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-gray-700 mb-1">
                    المبلغ المطلوب صرفه (ج.م) *
                  </label>
                  <NumericInput
                    name="amount"
                    step="0.01"
                    min="0.01"
                    required
                    value={roundMoney(formData.amount)}
                    onChange={(e) => setFormData({ ...formData, amount: roundMoney(e.target.value) })}
                    className="w-full border border-gray-300 rounded-lg p-2.5 text-sm focus:outline-hidden focus:border-primary font-mono font-bold"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-gray-700 mb-1">
                    الخزينة المنصرف منها *
                  </label>
                  <select
                    name="cashbox_id"
                    value={formData.cashbox_id}
                    onChange={(e) => setFormData({ ...formData, cashbox_id: e.target.value })}
                    className="w-full border border-gray-300 rounded-lg p-2.5 text-sm focus:outline-hidden focus:border-primary bg-white"
                  >
                    <option value="">اختر خزينة فعلية</option>
                    {cashboxes.map((cashbox) => (
                      <option key={cashbox.id} value={cashbox.id} disabled={cashbox.current_balance <= 0}>
                        {cashbox.name_ar} (الرصيد: {formatCurrency(cashbox.current_balance)}){cashbox.current_balance <= 0 ? " — غير متاح للصرف" : ""}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-gray-700 mb-1">
                    المستفيد / الجهة المدفوع لها *
                  </label>
                  <input
                    name="paid_to"
                    type="text"
                    required
                    placeholder="مثال: ورشة الأمل للميكانيكا"
                    value={formData.paid_to}
                    onChange={(e) => setFormData({ ...formData, paid_to: e.target.value })}
                    className="w-full border border-gray-300 rounded-lg p-2.5 text-sm focus:outline-hidden focus:border-primary"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-gray-700 mb-1">مرفق الإيصال أو الفاتورة (اختياري)</label>
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp,application/pdf"
                  onChange={(event) => setAttachmentFile(event.target.files?.[0] || null)}
                  className="w-full rounded-lg border border-gray-300 p-2 text-xs"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-gray-700 mb-1">
                  تفاصيل وبيان المصروف
                </label>
                <textarea
                  name="notes"
                  rows={2}
                  placeholder="شرح سبب الصرف، أرقام الشاحنات المعنية، أو تفاصيل الفاتورة..."
                  value={formData.notes}
                  onChange={(e) => setFormData({ ...formData, notes: e.target.value })}
                  className="w-full border border-gray-300 rounded-lg p-2.5 text-sm focus:outline-hidden focus:border-primary"
                />
              </div>

              {(() => {
                const selBox = cashboxes.find((c) => c.id === formData.cashbox_id);
                const maxAvailable = cashboxes.reduce((mx, c) => Math.max(mx, c.current_balance), 0);
                const exceedsMax = formData.amount > 0 && formData.amount > maxAvailable;
                const badBox = Boolean(selBox && (selBox.current_balance <= 0 || (formData.amount > 0 && formData.amount > selBox.current_balance)));
                const noPositiveBoxes = cashboxes.length > 0 && cashboxes.every((c) => c.current_balance <= 0);
                if (!badBox && !noPositiveBoxes && !exceedsMax) return null;
                return (
                  <p role="alert" className="rounded-lg border border-rose-300 bg-rose-50 px-3 py-2 text-xs font-bold text-rose-800">
                    {noPositiveBoxes
                      ? "جميع الخزائن والحسابات رصيدها صفر أو سالب حالياً — لا يمكن صرف أي مصروف قبل توريد رصيد."
                      : selBox
                        ? `تنبيه: رصيد "${selBox.name_ar}" المتاح (${formatCurrency(Number(selBox.current_balance || 0))}) لا يكفي لصرف ${formatCurrency(Number(formData.amount || 0))}.`
                        : `تنبيه: المبلغ المطلوب (${formatCurrency(Number(formData.amount || 0))}) يتجاوز أكبر رصيد متاح (${formatCurrency(maxAvailable)}).`}
                  </p>
                );
              })()}

              <div className="flex items-center justify-end gap-3 pt-3 border-t border-gray-100">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setIsModalOpen(false)}
                >
                  إلغاء
                </Button>
                <Button
                  type="button"
                  disabled={
                    saving ||
                    cashboxes.length === 0 ||
                    (() => {
                      const selBox = cashboxes.find((c) => c.id === formData.cashbox_id);
                      const maxAvailable = cashboxes.reduce((mx, c) => Math.max(mx, c.current_balance), 0);
                      if (formData.amount > 0 && formData.amount > maxAvailable) return true;
                      if (!selBox) return false;
                      return selBox.current_balance <= 0 || (formData.amount > 0 && formData.amount > selBox.current_balance);
                    })()
                  }
                  onClick={(event) => {
                    const form = event.currentTarget.closest("form");
                    if (!form) return;
                    void handleCreateExpense({ preventDefault: () => {}, currentTarget: form } as unknown as React.FormEvent<HTMLFormElement>);
                  }}
                  className="bg-brand hover:bg-brand-hover text-white disabled:opacity-50"
                >
                  {saving ? "جارٍ الحفظ..." : "صرف وقيد المصروف"}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}
    </AppShell>
  );
}
