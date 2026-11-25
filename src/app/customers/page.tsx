"use client";

import React, { useEffect, useState } from "react";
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
} from "lucide-react";
import { AppShell } from "@/components/layout/app-shell";
import { StatCard } from "@/components/ui/stat-card";
import { Button } from "@/components/ui/button";
import { formatCurrency, formatDate } from "@/lib/utils";
import { createClient } from "@/lib/supabase/client";
import { saveCustomerAction, deactivateCustomerAction } from "@/server/actions/masters";
import { buildWhatsAppUrl } from "@/lib/whatsapp";

interface CustomerRow {
  id: string;
  code: string;
  name_ar: string;
  phone: string;
  national_id?: string | null;
  address?: string | null;
  current_balance: number;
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

export default function CustomersPage() {
  const [customers, setCustomers] = useState<CustomerRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState("");
  const [hierarchyFilter, setHierarchyFilter] = useState<"ALL" | "PARENTS" | "SUBS" | "EXCEEDED">("ALL");

  const [selectedStatementCustomer, setSelectedStatementCustomer] = useState<CustomerRow | null>(null);
  const [statementEntries, setStatementEntries] = useState<any[]>([]);
  const [subFilterInStatement, setSubFilterInStatement] = useState<string>("ALL");

  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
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

  const loadCustomers = async () => {
    setLoading(true);
    const supabase = createClient();
    const { data, error } = await supabase
      .from("customers")
      .select("*")
      .order("parent_customer_id", { ascending: true, nullsFirst: true })
      .order("name_ar", { ascending: true });

    if (!error && data) {
      setCustomers(
        data.map((c: any) => ({
          ...c,
          current_balance: Number(c.current_balance || 0),
          credit_limit: Number(c.credit_limit || 0),
          sub_credit_limit: Number(c.sub_credit_limit || 0),
        }))
      );
    }
    setLoading(false);
  };

  useEffect(() => {
    void loadCustomers();
  }, []);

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
    const supabase = createClient();

    const [{ data: invs }, { data: recs }] = await Promise.all([
      supabase
        .from("sales_invoices")
        .select("id, invoice_number, invoice_date, total_amount, paid_amount, sub_customer_id, status")
        .eq("customer_id", customer.id)
        .in("status", ["APPROVED", "COMPLETED"]),
      supabase
        .from("receipts")
        .select("id, receipt_number, receipt_date, amount, payment_method, notes, verification_status")
        .eq("customer_id", customer.id)
        .eq("verification_status", "APPROVED"),
    ]);

    const raw: any[] = [];
    (invs || []).forEach((i: any) => {
      raw.push({
        date: i.invoice_date,
        doc_type: "INVOICE",
        doc_number: i.invoice_number,
        sub_customer_id: i.sub_customer_id,
        description: `فاتورة مبيعات رقم ${i.invoice_number}${i.sub_customer_id ? ` (المستلم: ${getParentName(i.sub_customer_id) || customers.find((x) => x.id === i.sub_customer_id)?.name_ar || "فرعي"})` : ""}`,
        debit: Number(i.total_amount),
        credit: Number(i.paid_amount),
      });
    });

    (recs || []).forEach((r: any) => {
      raw.push({
        date: r.receipt_date,
        doc_type: "RECEIPT",
        doc_number: r.receipt_number,
        sub_customer_id: null,
        description: `سند قبض ${r.receipt_number} (${r.payment_method}) ${r.notes ? "- " + r.notes : ""}`,
        debit: 0,
        credit: Number(r.amount),
      });
    });

    raw.sort((a, b) => a.date.localeCompare(b.date));
    setStatementEntries(raw);
  };

  const openEditModal = (c: CustomerRow) => {
    setEditingId(c.id);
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
    try {
      await saveCustomerAction({
        id: editingId || undefined,
        code: formData.code || `CUST-${Date.now().toString().slice(-4)}`,
        name_ar: formData.name_ar,
        phone: formData.phone,
        national_id: formData.national_id || null,
        address: formData.address || null,
        credit_limit: Number(formData.credit_limit || 0),
        payment_terms_days: Number(formData.payment_terms_days || 0),
        parent_customer_id: formData.parent_customer_id || null,
        sub_credit_limit: Number(formData.sub_credit_limit || 0),
        sub_period_type: formData.sub_period_type,
        invoice_print_preference: formData.invoice_print_preference,
        customer_tier: formData.customer_tier,
        is_active: true,
      });
      setIsAddModalOpen(false);
      setEditingId(null);
      await loadCustomers();
    } catch (err: any) {
      alert(err.message);
    }
  };

  const childSubCustomers = selectedStatementCustomer
    ? customers.filter((c) => c.parent_customer_id === selectedStatementCustomer.id)
    : [];

  const displayedStatement = statementEntries.filter(
    (entry) => subFilterInStatement === "ALL" || entry.sub_customer_id === subFilterInStatement
  );

  let runningBalance = 0;
  const statementWithRunning = displayedStatement.map((e) => {
    runningBalance += e.debit - e.credit;
    return { ...e, balance: runningBalance };
  });

  const totalDebt = parentAccounts.reduce((s, c) => s + Math.max(0, c.current_balance), 0);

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

          <Button
            onClick={() => {
              setEditingId(null);
              setFormData({
                code: `CUST-${(customers.length + 1).toString().padStart(3, "0")}`,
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
          </Button>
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
        <div className="flex flex-wrap items-center gap-3 justify-between">
          <div className="relative flex-1 min-w-[260px] max-w-md">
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

        {/* Table */}
        <div className="bg-surface border border-border rounded-card overflow-x-auto shadow-card">
          <table className="w-full text-right text-xs">
            <thead className="bg-[#f8fafc] border-b border-border text-muted">
              <tr>
                <th className="p-3.5 font-extrabold">العميل والنوع</th>
                <th className="p-3.5 font-extrabold">الهاتف / القومي</th>
                <th className="p-3.5 font-extrabold">التبعية (الحساب الأب)</th>
                <th className="p-3.5 font-extrabold">الرصيد الحالي</th>
                <th className="p-3.5 font-extrabold">الحد الأقصى / سقف الفرعي</th>
                <th className="p-3.5 font-extrabold text-center">إجراءات</th>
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
                            تحيته {subCount} فرعي
                          </span>
                        )}
                      </div>
                      <span className="text-[10px] text-muted">{c.code} | فئة: {c.customer_tier}</span>
                    </td>
                    <td className="p-3.5">
                      <div className="flex items-center gap-1"><Phone className="w-3 h-3 text-muted" /> {c.phone}</div>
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
                    <td className="p-3.5 font-black text-brand">
                      {c.parent_customer_id ? "يُرحّل على الأب" : formatCurrency(c.current_balance)}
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
                        <Button size="sm" variant="soft" onClick={() => handleOpenStatement(c)}>
                          <FileText className="w-3.5 h-3.5" />
                          <span>كشف حساب</span>
                        </Button>
                        <Button size="sm" variant="outline" onClick={() => openEditModal(c)}>
                          <Edit3 className="w-3.5 h-3.5" />
                        </Button>
                        {c.is_active && (
                          <Button
                            size="sm"
                            variant="destructive"
                            onClick={async () => {
                              if (confirm(`إيقاف العميل ${c.name_ar}؟`)) {
                                await deactivateCustomerAction(c.id);
                                await loadCustomers();
                              }
                            }}
                          >
                            <PowerOff className="w-3.5 h-3.5" />
                          </Button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Add / Edit Customer Modal */}
      {isAddModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <form onSubmit={handleSaveCustomer} className="bg-white rounded-2xl p-6 max-w-xl w-full space-y-4 shadow-2xl max-h-[90vh] overflow-y-auto">
            <div className="flex justify-between items-center border-b pb-3">
              <h3 className="font-extrabold text-base">{editingId ? "تعديل بيانات عميل" : "إضافة عميل جديد (رئيسي أو فرعي)"}</h3>
              <button type="button" onClick={() => setIsAddModalOpen(false)}><X className="w-5 h-5" /></button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div>
                <label className="block font-bold mb-1">اسم العميل / المقاول / المستلم *</label>
                <input required value={formData.name_ar} onChange={(e) => setFormData({ ...formData, name_ar: e.target.value })} className="w-full h-9 px-3 border rounded-lg" />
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
                    <input type="number" min="0" value={formData.sub_credit_limit} onChange={(e) => setFormData({ ...formData, sub_credit_limit: Number(e.target.value) })} className="w-full h-9 px-3 bg-white border rounded-lg font-bold" />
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
                  <input type="number" min="0" value={formData.credit_limit} onChange={(e) => setFormData({ ...formData, credit_limit: Number(e.target.value) })} className="w-full h-9 px-3 bg-white border rounded-lg font-bold" />
                </div>
              )}
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="outline" onClick={() => setIsAddModalOpen(false)}>إلغاء</Button>
              <Button type="submit">حفظ البيانات</Button>
            </div>
          </form>
        </div>
      )}

      {/* Statement Modal */}
      {selectedStatementCustomer && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl p-6 max-w-3xl w-full max-h-[90vh] overflow-y-auto space-y-4 shadow-2xl">
            <div className="flex justify-between items-start border-b pb-3">
              <div>
                <h3 className="font-extrabold text-base">كشف حساب: {selectedStatementCustomer.name_ar}</h3>
                <p className="text-xs text-muted">الرصيد الحالي: <strong>{formatCurrency(selectedStatementCustomer.current_balance)}</strong></p>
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
                <button onClick={() => setSelectedStatementCustomer(null)}><X className="w-5 h-5" /></button>
              </div>
            </div>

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

            <table className="w-full text-right text-xs border">
              <thead className="bg-gray-100">
                <tr>
                  <th className="p-2">التاريخ</th>
                  <th className="p-2">المستند والبيان</th>
                  <th className="p-2 text-center">عليه (مدين)</th>
                  <th className="p-2 text-center">سدد (دائن)</th>
                  <th className="p-2 text-left">الرصيد التراكمي</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {statementWithRunning.length === 0 ? (
                  <tr><td colSpan={5} className="p-6 text-center text-muted">لا توجد حركات مسجلة</td></tr>
                ) : statementWithRunning.map((row, idx) => (
                  <tr key={idx}>
                    <td className="p-2">{formatDate(row.date)}</td>
                    <td className="p-2 font-bold">{row.description}</td>
                    <td className="p-2 text-center text-rose-600 font-bold">{row.debit > 0 ? formatCurrency(row.debit) : "-"}</td>
                    <td className="p-2 text-center text-emerald-700 font-bold">{row.credit > 0 ? formatCurrency(row.credit) : "-"}</td>
                    <td className="p-2 text-left font-black">{formatCurrency(row.balance)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </AppShell>
  );
}
