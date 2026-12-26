"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { Users, PlusCircle, Edit3, Wallet, FileText, X, Phone, Trash2 } from "lucide-react";
import { AppShell } from "@/components/layout/app-shell";
import { StatCard } from "@/components/ui/stat-card";
import { Button } from "@/components/ui/button";
import { NumericInput } from "@/components/ui/numeric-input";
import { formatCurrency, formatDate, roundMoney } from "@/lib/utils";
import { createClient } from "@/lib/supabase/client";
import { useRealtimeRefresh } from "@/lib/supabase/realtime";
import { useShell } from "@/components/layout/shell-context";
import { saveContractorAction, recordContractorSettlementAction, deleteContractorAction } from "@/server/actions/contractors";

interface ContractorRow {
  id: string;
  code: string;
  name_ar: string;
  phone: string | null;
  national_id: string | null;
  address: string | null;
  commission_type: "FIXED" | "PERCENT";
  commission_value: number;
  current_balance: number;
  notes: string | null;
  is_active: boolean;
}

export default function ContractorsPage() {
  const { organizationId } = useShell();
  const [contractors, setContractors] = useState<ContractorRow[]>([]);
  const [cashboxes, setCashboxes] = useState<Array<{ id: string; name_ar: string; current_balance: number }>>([]);
  const [salesByContractor, setSalesByContractor] = useState<Map<string, { count: number; total: number; commission: number }>>(new Map());
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState("");
  const [successMsg, setSuccessMsg] = useState("");

  const [showModal, setShowModal] = useState(false);
  const [editingId, setEditingId] = useState<string | undefined>(undefined);
  const [formData, setFormData] = useState({
    name_ar: "",
    phone: "",
    national_id: "",
    address: "",
    commission_type: "FIXED" as "FIXED" | "PERCENT",
    commission_value: 0,
    notes: "",
    is_active: true,
  });

  const [settleTarget, setSettleTarget] = useState<ContractorRow | null>(null);
  const [settleAmount, setSettleAmount] = useState(0);
  const [settleBoxId, setSettleBoxId] = useState("");
  const [settleDate, setSettleDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [settleNotes, setSettleNotes] = useState("");

  const [statementTarget, setStatementTarget] = useState<ContractorRow | null>(null);
  const [statementInvoices, setStatementInvoices] = useState<any[]>([]);
  const [statementLedger, setStatementLedger] = useState<any[]>([]);
  const [busy, setBusy] = useState(false);

  const loadData = async (silent = false) => {
    if (!silent) setLoading(true);
    const supabase = createClient();
    const [{ data: cons }, { data: boxes }, { data: invs }] = await Promise.all([
      supabase.from("contractors").select("*").order("name_ar"),
      supabase.from("cashboxes").select("id,name_ar,current_balance").eq("is_active", true).order("name_ar"),
      supabase
        .from("sales_invoices")
        .select("id,contractor_id,total_amount,contractor_commission_amount,status")
        .not("contractor_id", "is", null)
        .in("status", ["APPROVED", "COMPLETED"]),
    ]);

    const agg = new Map<string, { count: number; total: number; commission: number }>();
    (invs || []).forEach((inv: any) => {
      const prev = agg.get(inv.contractor_id) || { count: 0, total: 0, commission: 0 };
      prev.count += 1;
      prev.total += Number(inv.total_amount || 0);
      prev.commission += Number(inv.contractor_commission_amount || 0);
      agg.set(inv.contractor_id, prev);
    });

    setSalesByContractor(agg);
    setContractors((cons || []) as ContractorRow[]);
    setCashboxes((boxes || []) as any[]);
    if (boxes?.[0] && !settleBoxId) setSettleBoxId(boxes[0].id);
    setLoading(false);
  };

  useRealtimeRefresh(
    ["contractors", "contractor_ledger_entries", "sales_invoices", "cashboxes"],
    () => loadData(true),
    () => !showModal && !settleTarget && !busy
  );

  useEffect(() => {
    void loadData();
  }, [organizationId]);

  const openStatement = async (c: ContractorRow) => {
    setStatementTarget(c);
    const supabase = createClient();
    const [{ data: invs }, { data: ledger }] = await Promise.all([
      supabase
        .from("sales_invoices")
        .select("id,invoice_number,invoice_date,customer_name_snap,total_amount,contractor_commission_amount,status")
        .eq("contractor_id", c.id)
        .order("invoice_date", { ascending: false }),
      supabase
        .from("contractor_ledger_entries")
        .select("*, cashbox:cashboxes(name_ar)")
        .eq("contractor_id", c.id)
        .order("entry_date", { ascending: false })
        .order("created_at", { ascending: false }),
    ]);
    setStatementInvoices(invs || []);
    setStatementLedger(ledger || []);
  };

  const totalDue = contractors.reduce((s, c) => s + Math.max(0, Number(c.current_balance || 0)), 0);
  const totalSalesBrought = Array.from(salesByContractor.values()).reduce((s, x) => s + x.total, 0);

  return (
    <AppShell title="المقاولون وعمولات المبيعات" breadcrumb="المقاولون والعمولات">
      <div className="space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h1 className="text-xl md:text-2xl font-extrabold flex items-center gap-2">
              <Users className="w-6 h-6 text-brand" />
              <span>إدارة المقاولين وتتبع عمولات البيع</span>
            </h1>
            <p className="text-xs text-muted mt-1">تحديد عمولة كل مقاول (مبلغ ثابت أو نسبة مئوية) وتتبع المبيعات التي يجلبها وصرف عمولته</p>
          </div>
          <Button
            onClick={() => {
              setEditingId(undefined);
              setErrorMsg("");
              setFormData({ name_ar: "", phone: "", national_id: "", address: "", commission_type: "FIXED", commission_value: 0, notes: "", is_active: true });
              setShowModal(true);
            }}
          >
            <PlusCircle className="w-4 h-4" />
            <span>إضافة مقاول جديد</span>
          </Button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <StatCard title="عدد المقاولين المسجلين" value={contractors.length} icon={<Users className="w-5 h-5 text-brand" />} />
          <StatCard title="إجمالي المبيعات عبر المقاولين" value={formatCurrency(totalSalesBrought)} icon={<FileText className="w-5 h-5 text-blue-600" />} />
          <StatCard title="إجمالي العمولات المستحقة للصرف" value={formatCurrency(totalDue)} icon={<Wallet className="w-5 h-5 text-emerald-700" />} />
        </div>

        {errorMsg && <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs font-bold text-rose-800">{errorMsg}</p>}
        {successMsg && <p role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs font-bold text-emerald-800">{successMsg}</p>}

        <div className="rounded-card border border-border bg-surface shadow-card overflow-hidden">
          <div className="divide-y divide-border/70 md:hidden">
            {loading ? (
              <p className="p-8 text-center text-xs text-muted">جارٍ التحميل...</p>
            ) : contractors.length === 0 ? (
              <p className="p-8 text-center text-xs text-muted">لم يُضف أي مقاول بعد. أضف أول مقاول من الزر بالأعلى.</p>
            ) : contractors.map((c) => {
              const stats = salesByContractor.get(c.id) || { count: 0, total: 0, commission: 0 };
              return (
                <article key={c.id} className="p-4 space-y-3 text-xs">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <h2 className="font-bold text-sm text-foreground truncate">{c.name_ar}</h2>
                      <p className="text-[11px] text-muted mt-0.5"><Phone className="w-3 h-3 inline ml-1" />{c.phone || "-"} · {c.code}</p>
                    </div>
                    <strong className="font-black text-emerald-700 shrink-0">{formatCurrency(Number(c.current_balance || 0))}</strong>
                  </div>
                  <div className="grid grid-cols-2 gap-2 rounded-lg bg-[#f8fafc] p-2.5">
                    <div>
                      <span className="block text-[10px] text-muted">نظام العمولة</span>
                      <strong className="font-bold">
                        {c.commission_type === "PERCENT"
                          ? `${c.commission_value}%`
                          : formatCurrency(Number(c.commission_value))}
                      </strong>
                    </div>
                    <div>
                      <span className="block text-[10px] text-muted">مبيعات جلبها</span>
                      <strong className="font-bold">{stats.count} فاتورة ({formatCurrency(stats.total)})</strong>
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    <Button size="sm" variant="soft" onClick={() => void openStatement(c)}>
                      <FileText className="w-3.5 h-3.5" />
                      <span>المبيعات والعمولات</span>
                    </Button>
                    <Button
                      size="sm"
                      variant="default"
                      onClick={() => {
                        setSettleTarget(c);
                        setSettleAmount(roundMoney(Math.max(0, Number(c.current_balance || 0))));
                        setSettleNotes("");
                        setErrorMsg("");
                      }}
                    >
                      <Wallet className="w-3.5 h-3.5" />
                      <span>صرف عمولة</span>
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        setEditingId(c.id);
                        setErrorMsg("");
                        setFormData({
                          name_ar: c.name_ar,
                          phone: c.phone || "",
                          national_id: c.national_id || "",
                          address: c.address || "",
                          commission_type: c.commission_type,
                          commission_value: Number(c.commission_value),
                          notes: c.notes || "",
                          is_active: c.is_active,
                        });
                        setShowModal(true);
                      }}
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                      <span>تعديل</span>
                    </Button>
                    <Button
                      size="sm"
                      variant="destructive"
                      disabled={busy}
                      onClick={async () => {
                        if (!confirm(`حذف المقاول "${c.name_ar}"؟`)) return;
                        setBusy(true);
                        setErrorMsg("");
                        const res = await deleteContractorAction(c.id);
                        setBusy(false);
                        if (!res.success) {
                          setErrorMsg(res.message);
                          return;
                        }
                        setSuccessMsg("تم حذف المقاول بنجاح.");
                        await loadData(true);
                      }}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>حذف</span>
                    </Button>
                  </div>
                </article>
              );
            })}
          </div>
          <div className="hidden md:block overflow-x-auto">
          <table className="w-full text-right text-xs">
            <thead className="bg-[#f8fafc] border-b border-border text-muted">
              <tr>
                <th className="p-3 font-extrabold">المقاول</th>
                <th className="p-3 font-extrabold">الهاتف</th>
                <th className="p-3 font-extrabold">نظام العمولة</th>
                <th className="p-3 font-extrabold text-center">مبيعات جلبها</th>
                <th className="p-3 font-extrabold text-center">الرصيد المستحق</th>
                <th className="p-3 font-extrabold text-center">إجراءات</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/70">
              {loading ? (
                <tr><td colSpan={6} className="p-8 text-center text-muted">جارٍ التحميل...</td></tr>
              ) : contractors.length === 0 ? (
                <tr><td colSpan={6} className="p-8 text-center text-muted">لم يُضف أي مقاول بعد. أضف أول مقاول من الزر بالأعلى.</td></tr>
              ) : contractors.map((c) => {
                const stats = salesByContractor.get(c.id) || { count: 0, total: 0, commission: 0 };
                return (
                  <tr key={c.id} className="hover:bg-[#fafbfd]">
                    <td className="p-3.5 font-bold">
                      {c.name_ar}
                      <span className="block text-[10px] text-muted">{c.code}</span>
                    </td>
                    <td className="p-3.5"><Phone className="w-3 h-3 inline ml-1 text-muted" />{c.phone || "-"}</td>
                    <td className="p-3.5 font-bold">
                      {c.commission_type === "PERCENT"
                        ? `${c.commission_value}% من الفاتورة`
                        : `${formatCurrency(Number(c.commission_value))} مبلغ ثابت`}
                    </td>
                    <td className="p-3.5 text-center">
                      <strong>{stats.count} فاتورة</strong>
                      <span className="block text-[10px] text-muted">{formatCurrency(stats.total)}</span>
                    </td>
                    <td className="p-3.5 text-center font-black text-emerald-700">{formatCurrency(Number(c.current_balance || 0))}</td>
                    <td className="p-3">
                      <div className="flex flex-wrap justify-center gap-1.5">
                        <Button size="sm" variant="soft" onClick={() => void openStatement(c)}>
                          <FileText className="w-3.5 h-3.5" />
                          <span>المبيعات والعمولات</span>
                        </Button>
                        <Button
                          size="sm"
                          variant="default"
                          onClick={() => {
                            setSettleTarget(c);
                            setSettleAmount(roundMoney(Math.max(0, Number(c.current_balance || 0))));
                            setSettleNotes("");
                            setErrorMsg("");
                          }}
                        >
                          <Wallet className="w-3.5 h-3.5" />
                          <span>صرف عمولة</span>
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          title="تعديل بيانات المقاول"
                          onClick={() => {
                            setEditingId(c.id);
                            setErrorMsg("");
                            setFormData({
                              name_ar: c.name_ar,
                              phone: c.phone || "",
                              national_id: c.national_id || "",
                              address: c.address || "",
                              commission_type: c.commission_type,
                              commission_value: Number(c.commission_value),
                              notes: c.notes || "",
                              is_active: c.is_active,
                            });
                            setShowModal(true);
                          }}
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                          <span>تعديل</span>
                        </Button>
                        <Button
                          size="sm"
                          variant="destructive"
                          title="حذف المقاول"
                          disabled={busy}
                          onClick={async () => {
                            if (!confirm(`حذف المقاول "${c.name_ar}"؟`)) return;
                            setBusy(true);
                            setErrorMsg("");
                            const res = await deleteContractorAction(c.id);
                            setBusy(false);
                            if (!res.success) {
                              setErrorMsg(res.message);
                              return;
                            }
                            setSuccessMsg("تم حذف المقاول بنجاح.");
                            await loadData(true);
                          }}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>حذف</span>
                        </Button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          </div>
        </div>
      </div>

      {showModal && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setBusy(true);
              setErrorMsg("");
              const res = await saveContractorAction({ id: editingId, ...formData });
              setBusy(false);
              if (!res.success) { setErrorMsg(res.message); return; }
              setShowModal(false);
              setSuccessMsg("تم حفظ بيانات المقاول بنجاح.");
              await loadData(true);
            }}
            className="bg-white rounded-2xl p-6 max-w-lg w-full space-y-3 text-xs shadow-2xl"
          >
            <div className="flex justify-between items-center border-b pb-2">
              <h3 className="font-extrabold text-base">{editingId ? "تعديل بيانات المقاول" : "إضافة مقاول جديد"}</h3>
              <button type="button" onClick={() => setShowModal(false)}><X className="w-5 h-5" /></button>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="col-span-2">
                <label className="block font-bold mb-1">اسم المقاول *</label>
                <input required value={formData.name_ar} onChange={(e) => setFormData({ ...formData, name_ar: e.target.value })} className="w-full h-9 px-3 border rounded-lg font-bold" />
              </div>
              <div>
                <label className="block font-bold mb-1">رقم الهاتف</label>
                <input value={formData.phone} onChange={(e) => setFormData({ ...formData, phone: e.target.value })} className="w-full h-9 px-3 border rounded-lg" />
              </div>
              <div>
                <label className="block font-bold mb-1">الرقم القومي</label>
                <input value={formData.national_id} onChange={(e) => setFormData({ ...formData, national_id: e.target.value })} className="w-full h-9 px-3 border rounded-lg" />
              </div>
              <div>
                <label className="block font-bold mb-1">نوع العمولة</label>
                <select value={formData.commission_type} onChange={(e) => setFormData({ ...formData, commission_type: e.target.value as any })} className="w-full h-9 px-2 border rounded-lg font-bold">
                  <option value="FIXED">مبلغ ثابت لكل فاتورة (ج.م)</option>
                  <option value="PERCENT">نسبة مئوية من الفاتورة (%)</option>
                </select>
              </div>
              <div>
                <label className="block font-bold mb-1">{formData.commission_type === "PERCENT" ? "النسبة (%)" : "المبلغ (ج.م)"}</label>
                <NumericInput min="0" step="0.01" required value={roundMoney(formData.commission_value)} onChange={(e) => setFormData({ ...formData, commission_value: roundMoney(e.target.value) })} className="w-full h-9 px-3 border rounded-lg font-bold" />
              </div>
              <div className="col-span-2">
                <label className="block font-bold mb-1">ملاحظات</label>
                <input value={formData.notes} onChange={(e) => setFormData({ ...formData, notes: e.target.value })} className="w-full h-9 px-3 border rounded-lg" />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="outline" onClick={() => setShowModal(false)}>إلغاء</Button>
              <Button type="submit" disabled={busy}>{busy ? "جارٍ الحفظ..." : "حفظ البيانات"}</Button>
            </div>
          </form>
        </div>
      )}

      {settleTarget && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setBusy(true);
              setErrorMsg("");
              const res = await recordContractorSettlementAction({
                contractor_id: settleTarget.id,
                entry_date: settleDate,
                amount: settleAmount,
                cashbox_id: settleBoxId,
                notes: settleNotes,
              });
              setBusy(false);
              if (!res.success) { setErrorMsg(res.message); return; }
              setSettleTarget(null);
              setSuccessMsg(`تم صرف عمولة ${formatCurrency(settleAmount)} للمقاول ${settleTarget.name_ar}.`);
              await loadData(true);
            }}
            className="bg-white rounded-2xl p-6 max-w-md w-full space-y-3 text-xs shadow-2xl"
          >
            <div className="flex justify-between items-center border-b pb-2">
              <h3 className="font-extrabold text-base">صرف عمولة — {settleTarget.name_ar}</h3>
              <button type="button" onClick={() => setSettleTarget(null)}><X className="w-5 h-5" /></button>
            </div>
            <div>
              <label className="block font-bold mb-1">الخزينة / البنك الصادر</label>
              <select value={settleBoxId} onChange={(e) => setSettleBoxId(e.target.value)} className="w-full h-9 px-2 border rounded-lg font-bold">
                {cashboxes.map((b) => {
                  const bal = Number(b.current_balance || 0);
                  const disabled = bal <= 0;
                  return (
                    <option key={b.id} value={b.id} disabled={disabled}>
                      {b.name_ar} ({formatCurrency(bal)}){disabled ? " — غير متاح للصرف" : ""}
                    </option>
                  );
                })}
              </select>
              {(() => {
                const box = cashboxes.find((b) => b.id === settleBoxId);
                const avail = Number(box?.current_balance || 0);
                if (!box || (avail > 0 && settleAmount <= avail)) return null;
                return (
                  <p role="alert" className="mt-1.5 rounded-lg border border-rose-300 bg-rose-50 px-2.5 py-1.5 text-[11px] font-bold text-rose-800">
                    رصيد «{box.name_ar}» المتاح ({formatCurrency(avail)}) لا يكفي لصرف مبلغ {formatCurrency(settleAmount)}.
                  </p>
                );
              })()}
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block font-bold mb-1">المبلغ المصروف</label>
                <NumericInput min="0.01" step="0.01" required value={roundMoney(settleAmount)} onChange={(e) => setSettleAmount(roundMoney(e.target.value))} className="w-full h-9 px-2 border rounded-lg font-black" />
              </div>
              <div>
                <label className="block font-bold mb-1">التاريخ</label>
                <input type="date" required value={settleDate} onChange={(e) => setSettleDate(e.target.value)} className="w-full h-9 px-2 border rounded-lg font-bold" />
              </div>
            </div>
            <div>
              <label className="block font-bold mb-1">البيان</label>
              <input value={settleNotes} onChange={(e) => setSettleNotes(e.target.value)} className="w-full h-9 px-2 border rounded-lg" placeholder="صرف مستحقات عمولة مقاول..." />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="outline" onClick={() => setSettleTarget(null)}>إلغاء</Button>
              <Button
                type="submit"
                disabled={
                  busy ||
                  (() => {
                    const box = cashboxes.find((b) => b.id === settleBoxId);
                    const avail = Number(box?.current_balance || 0);
                    return !box || avail <= 0 || settleAmount > avail;
                  })()
                }
              >
                {busy ? "جارٍ الصرف..." : "تأكيد الصرف"}
              </Button>
            </div>
          </form>
        </div>
      )}

      {statementTarget && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl p-6 max-w-3xl w-full max-h-[85vh] overflow-y-auto space-y-4 text-xs shadow-2xl">
            <div className="flex justify-between items-center border-b pb-2">
              <h3 className="font-extrabold text-base">سجل مبيعات وعمولات المقاول: {statementTarget.name_ar}</h3>
              <button type="button" onClick={() => setStatementTarget(null)}><X className="w-5 h-5" /></button>
            </div>
            <div>
              <h4 className="font-bold text-sm mb-2">الفواتير المسجلة عن طريق المقاول ({statementInvoices.length})</h4>
              <table className="w-full text-right border text-xs">
                <thead className="bg-gray-100">
                  <tr>
                    <th className="p-2">الفاتورة</th>
                    <th className="p-2">التاريخ</th>
                    <th className="p-2">العميل</th>
                    <th className="p-2 text-center">قيمة الفاتورة</th>
                    <th className="p-2 text-left">العمولة</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {statementInvoices.length === 0 ? (
                    <tr><td colSpan={5} className="p-4 text-center text-muted">لا توجد فواتير مسجلة لهذا المقاول.</td></tr>
                  ) : statementInvoices.map((inv) => (
                    <tr key={inv.id}>
                      <td className="p-2 font-bold text-brand"><Link href={`/sales/${inv.id}`} className="hover:underline">{inv.invoice_number}</Link></td>
                      <td className="p-2">{formatDate(inv.invoice_date)}</td>
                      <td className="p-2">{inv.customer_name_snap || "-"}</td>
                      <td className="p-2 text-center font-bold">{formatCurrency(Number(inv.total_amount || 0))}</td>
                      <td className="p-2 text-left font-black text-emerald-700">{formatCurrency(Number(inv.contractor_commission_amount || 0))}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div>
              <h4 className="font-bold text-sm mb-2">حركات حساب العمولة والصرف ({statementLedger.length})</h4>
              <table className="w-full text-right border text-xs">
                <thead className="bg-gray-100">
                  <tr>
                    <th className="p-2">التاريخ</th>
                    <th className="p-2">النوع</th>
                    <th className="p-2">البيان</th>
                    <th className="p-2 text-left">المبلغ</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {statementLedger.length === 0 ? (
                    <tr><td colSpan={4} className="p-4 text-center text-muted">لا توجد حركات مالية مسجلة.</td></tr>
                  ) : statementLedger.map((entry) => (
                    <tr key={entry.id}>
                      <td className="p-2">{formatDate(entry.entry_date)}</td>
                      <td className="p-2 font-bold">{entry.entry_type === "COMMISSION" ? "استحقاق عمولة" : entry.entry_type === "SETTLEMENT" ? "صرف عمولة" : "تسوية"}</td>
                      <td className="p-2">{entry.notes || "-"}</td>
                      <td className={`p-2 text-left font-black ${Number(entry.signed_amount) >= 0 ? "text-emerald-700" : "text-rose-700"}`}>
                        {Number(entry.signed_amount) >= 0 ? "+" : "-"}{formatCurrency(Math.abs(Number(entry.signed_amount)))}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </AppShell>
  );
}
