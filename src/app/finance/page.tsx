"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import {
  Wallet,
  CheckCircle2,
  XCircle,
  Clock,
  Image as ImageIcon,
  ArrowDownLeft,
  ArrowUpRight,
  Upload,
  Printer,
} from "lucide-react";
import { AppShell } from "@/components/layout/app-shell";
import { StatCard } from "@/components/ui/stat-card";
import { Button } from "@/components/ui/button";
import { NumericInput } from "@/components/ui/numeric-input";
import { PanelDialog } from "@/components/ui/panel-dialog";
import { formatCurrency, formatDate, roundMoney } from "@/lib/utils";
import { createClient } from "@/lib/supabase/client";
import { useRealtimeRefresh } from "@/lib/supabase/realtime";
import {
  verifyReceiptTransferAction,
  createReceiptVoucherAction,
  createPaymentVoucherAction,
} from "@/server/actions/finance";
import { useShell } from "@/components/layout/shell-context";

function formatCashMovementNoteAr(notes: string | null | undefined): string {
  const raw = String(notes || "-");
  return raw
    .replace(/\(MAINTENANCE\)/g, "(صيانة شاحنات ومعدات)")
    .replace(/\(UTILITIES\)/g, "(كهرباء ومياه ومرافق)")
    .replace(/\(RENT\)/g, "(إيجار مخازن ومقرات)")
    .replace(/\(SALARIES\)/g, "(رواتب وعمالة)")
    .replace(/\(BUFFET\)/g, "(بوفيه وضيافة)")
    .replace(/\(GENERAL\)/g, "(مصروفات عامة)");
}

export default function FinancePage() {
  const { organizationId, userAccess } = useShell();
  const [activeTab, setActiveTab] = useState<"CASHBOXES" | "PENDING_VERIFICATION" | "LEDGER">("CASHBOXES");
  const [cashboxes, setCashboxes] = useState<any[]>([]);
  const [movements, setMovements] = useState<any[]>([]);
  const [voucherNumbersById, setVoucherNumbersById] = useState<Record<string, string>>({});
  const [pendingReceipts, setPendingReceipts] = useState<any[]>([]);
  const [customers, setCustomers] = useState<any[]>([]);
  const [suppliers, setSuppliers] = useState<any[]>([]);
  const [paymentMethods, setPaymentMethods] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [showReceiptModal, setShowReceiptModal] = useState(false);
  const [recCustId, setRecCustId] = useState("");
  const [recMethodId, setRecMethodId] = useState("");
  const [recAmount, setRecAmount] = useState(0);
  const [recProof, setRecProof] = useState<File | null>(null);
  const [recNotes, setRecNotes] = useState("");

  const [showPayModal, setShowPayModal] = useState(false);
  const [paySupId, setPaySupId] = useState("");
  const [payBoxId, setPayBoxId] = useState("");
  const [payAmount, setPayAmount] = useState(0);
  const [payDirection, setPayDirection] = useState<"PAYMENT" | "REFUND">("PAYMENT");
  const [payNotes, setPayNotes] = useState("");


  const loadFinance = async (silent = true) => {
    if (!silent) setLoading(true);
    const supabase = createClient();
    const [
      { data: boxes },
      { data: movs },
      { data: recs },
      { data: custs },
      { data: sups },
      { data: methods },
      { data: allRecNums },
      { data: allPayNums },
    ] = await Promise.all([
      supabase.from("cashboxes").select("*").eq("is_active", true).order("current_balance", { ascending: false }),
      supabase.from("cash_movements").select("*, cashbox:cashboxes(name_ar)").order("created_at", { ascending: false }).limit(50),
      supabase.from("receipts").select("*, customer:customers(name_ar)").eq("verification_status", "PENDING_REVIEW").order("created_at", { ascending: false }),
      supabase.from("customers").select("id,name_ar").is("parent_customer_id", null).eq("is_active", true),
      supabase.from("suppliers").select("id,name_ar").eq("is_active", true),
      supabase.from("payment_methods").select("*").eq("is_active", true).order("sort_order"),
      supabase.from("receipts").select("id,receipt_number").order("created_at", { ascending: false }).limit(200),
      supabase.from("payments").select("id,payment_number").order("created_at", { ascending: false }).limit(200),
    ]);

    const numMap: Record<string, string> = {};
    (allRecNums || []).forEach((r: any) => { if (r.id && r.receipt_number) numMap[r.id] = r.receipt_number; });
    (allPayNums || []).forEach((p: any) => { if (p.id && p.payment_number) numMap[p.id] = p.payment_number; });
    setVoucherNumbersById(numMap);
    setCashboxes(boxes || []);
    setMovements(movs || []);
    setPendingReceipts(recs || []);
    setCustomers(custs || []);
    setSuppliers(sups || []);
    setPaymentMethods(methods || []);
    if (boxes?.[0]) {
      const positive = boxes.find((b: any) => Number(b.current_balance || 0) > 0);
      setPayBoxId((positive || boxes[0]).id);
    }
    if (methods?.[0]) setRecMethodId(methods[0].id);
    if (custs?.[0]) setRecCustId(custs[0].id);
    if (sups?.[0]) setPaySupId(sups[0].id);
    setLoading(false);
  };

  useRealtimeRefresh(
    ["cashboxes", "cash_movements", "receipts", "customers", "suppliers", "payment_methods", "payments", "expenses"],
    () => loadFinance(true),
    () => !showReceiptModal && !showPayModal && !busy
  );

  useEffect(() => {
    void loadFinance();
  }, []);

  const handleOpenProof = async (path: string) => {
    const supabase = createClient();
    const { data, error } = await supabase.storage.from("erp-documents").createSignedUrl(path, 180);
    if (error || !data) {
      alert("تعذر فتح الصورة");
      return;
    }
    setPreviewUrl(data.signedUrl);
  };

  const totalCash = cashboxes.reduce((s, b) => s + Number(b.current_balance || 0), 0);

  return (
    <AppShell title="الخزينة والحسابات واعتماد التحويلات" breadcrumb="الخزنة والحسابات">
      <div className="space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h1 className="text-xl md:text-2xl font-extrabold flex items-center gap-2">
              <Wallet className="w-6 h-6 text-brand" />
              <span>الخزائن والبنوك واعتماد التحويلات المصورة</span>
            </h1>
            <p className="text-xs text-muted mt-1">متابعة الأرصدة الحية، سندات القبض والصرف، واعتماد صور التحويل البنكي وإنستاباي</p>
          </div>
          <div className="flex gap-2">
            <Button variant="default" onClick={() => setShowReceiptModal(true)}>
              <ArrowDownLeft className="w-4 h-4" />
              <span>سند قبض جديد</span>
            </Button>
            <Button variant="secondary" onClick={() => { setPayDirection("PAYMENT"); setShowPayModal(true); }}>
              <ArrowUpRight className="w-4 h-4" />
              <span>سند صرف / استرداد مورد</span>
            </Button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <StatCard title="إجمالي الأرصدة النقدية والبنكية" value={loading ? "..." : formatCurrency(totalCash)} icon={<Wallet className="w-5 h-5 text-brand" />} />
          <StatCard title="تحويلات مصورة بانتظار المراجعة" value={loading ? "..." : pendingReceipts.length} subtitle="لم تُضف للخزينة بعد" icon={<Clock className="w-5 h-5 text-amber-600" />} onClick={() => setActiveTab("PENDING_VERIFICATION")} />
          <StatCard title="حسابات الخزائن والبنوك" value={loading ? "..." : cashboxes.length} icon={<Wallet className="w-5 h-5 text-blue-600" />} onClick={() => setActiveTab("CASHBOXES")} />
        </div>

        <div className="flex gap-2 bg-surface p-1.5 rounded-xl border w-fit">
          <button
            onClick={() => setActiveTab("CASHBOXES")}
            className={`px-4 py-2 rounded-lg text-xs font-extrabold ${activeTab === "CASHBOXES" ? "bg-brand text-white" : "text-muted"}`}
          >
            الخزائن والبنوك
          </button>
          <button
            onClick={() => setActiveTab("PENDING_VERIFICATION")}
            className={`px-4 py-2 rounded-lg text-xs font-extrabold flex items-center gap-1.5 ${
              activeTab === "PENDING_VERIFICATION" ? "bg-nav text-white" : "text-muted"
            }`}
          >
            <span>مراجعة صور التحويلات ({pendingReceipts.length})</span>
          </button>
          <button
            onClick={() => setActiveTab("LEDGER")}
            className={`px-4 py-2 rounded-lg text-xs font-extrabold ${activeTab === "LEDGER" ? "bg-nav text-white" : "text-muted"}`}
          >
            دفتر الحركات النقدية
          </button>
        </div>

        {activeTab === "CASHBOXES" && (
          loading ? (
            <div className="bg-surface border border-border rounded-card p-8 text-center text-xs text-muted shadow-card">
              جاري تحميل الخزائن والحسابات البنكية...
            </div>
          ) : cashboxes.length === 0 ? (
            <div className="bg-surface border border-border rounded-card p-8 text-center text-xs text-muted shadow-card">
              لا توجد خزائن أو حسابات بنكية نشطة مسجلة حالياً. يمكنك إضافتها أو ربطها من صفحة الإعدادات.
            </div>
          ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {cashboxes.map((box) => (
              <div key={box.id} className="bg-surface border border-border rounded-card p-5 space-y-3 shadow-card">
                <div className="flex justify-between items-start">
                  <div>
                    <span className="text-[10px] font-bold px-2 py-0.5 bg-gray-100 rounded">{box.type === "BANK" ? "حساب بنكي" : "خزينة نقدية"}</span>
                    <h3 className="text-base font-extrabold mt-1">{box.name_ar}</h3>
                  </div>
                  <strong className="text-xl font-black text-brand">{formatCurrency(Number(box.current_balance))}</strong>
                </div>
              </div>
            ))}
          </div>
          )
        )}

        {activeTab === "PENDING_VERIFICATION" && (
          <div className="bg-surface border border-border rounded-card p-5 space-y-3">
            {pendingReceipts.length === 0 ? (
              <p className="text-xs text-muted text-center py-6">لا توجد تحويلات مصورة معلقة حالياً — كل التحويلات مراجعة.</p>
            ) : pendingReceipts.map((r) => (
              <div key={r.id} className="p-4 rounded-xl border bg-amber-50/40 flex flex-wrap items-center justify-between gap-4 text-xs">
                <div className="space-y-1">
                  <strong className="text-sm block">{r.receipt_number} — {r.customer?.name_ar || "عميل"}</strong>
                  <span className="text-muted block">الطريقة: {r.payment_method} | التاريخ: {formatDate(r.receipt_date)}</span>
                  <span className="font-black text-brand text-sm block">{formatCurrency(Number(r.amount))}</span>
                </div>
                <div className="flex items-center gap-2">
                  {r.proof_image_url && (
                    <Button size="sm" variant="outline" onClick={() => handleOpenProof(r.proof_image_url)}>
                      <ImageIcon className="w-4 h-4" />
                      <span>عرض صورة الإيصال</span>
                    </Button>
                  )}
                  <Button
                    size="sm"
                    variant="default"
                    disabled={busy}
                    onClick={async () => {
                      setBusy(true);
                      try {
                        const res = await verifyReceiptTransferAction({ receiptId: r.id, decision: "APPROVED" });
                        if (!res.success) { alert(res.message); return; }
                        await loadFinance();
                      } catch (error: any) { alert(error.message || "تعذر اعتماد التحويل."); }
                      finally { setBusy(false); }
                    }}
                  >
                    <CheckCircle2 className="w-4 h-4" />
                    <span>تأكيد وصول المبلغ</span>
                  </Button>
                  <Button
                    size="sm"
                    variant="destructive"
                    disabled={busy}
                    onClick={async () => {
                      const note = prompt("سبب الرفض:");
                      if (!note) return;
                      setBusy(true);
                      try {
                        const res = await verifyReceiptTransferAction({ receiptId: r.id, decision: "REJECTED", reviewNote: note });
                        if (!res.success) { alert(res.message); return; }
                        await loadFinance();
                      } catch (error: any) { alert(error.message || "تعذر رفض التحويل."); }
                      finally { setBusy(false); }
                    }}
                  >
                    <XCircle className="w-4 h-4" />
                    <span>رفض</span>
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}

        {activeTab === "LEDGER" && (
          <div className="bg-surface border border-border rounded-card overflow-x-auto">
            <table className="w-full text-right text-xs">
              <thead className="bg-gray-100">
                <tr>
                  <th className="p-3">التاريخ</th>
                  <th className="p-3">الخزينة / البنك</th>
                  <th className="p-3">النوع</th>
                  <th className="p-3">البيان</th>
                  <th className="p-3 text-left">المبلغ</th>
                  <th className="p-3 text-center">طباعة السند</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {loading ? <tr><td colSpan={6} className="p-6 text-center">جاري التحميل...</td></tr> : movements.map((m) => {
                  const voucherNumber = m.source_doc_id ? voucherNumbersById[m.source_doc_id] : "";
                  return (
                  <tr key={m.id}>
                    <td className="p-3">{formatDate(m.created_at)}</td>
                    <td className="p-3 font-bold">{m.cashbox?.name_ar}</td>
                    <td className="p-3">{m.movement_type === "RECEIPT" ? "قبض (+)" : "صرف (-)"}</td>
                    <td className="p-3">{formatCashMovementNoteAr(m.notes)}</td>
                    <td className={`p-3 text-left font-black ${m.movement_type === "RECEIPT" ? "text-emerald-700" : "text-rose-600"}`}>
                      {formatCurrency(Number(m.amount))}
                    </td>
                    <td className="p-3 text-center">
                      {voucherNumber ? (
                        <Link
                          href={`/finance/voucher/${encodeURIComponent(voucherNumber)}`}
                          className="inline-flex items-center gap-1 rounded-md border border-border bg-white px-2.5 py-1 text-[11px] font-bold text-foreground hover:bg-gray-50"
                        >
                          <Printer className="h-3.5 w-3.5" />
                          <span>{voucherNumber}</span>
                        </Link>
                      ) : (
                        <span className="text-muted">—</span>
                      )}
                    </td>
                  </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Image Preview Modal */}
      {previewUrl && (
        <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4" onClick={() => setPreviewUrl(null)}>
          <div className="bg-white p-3 rounded-2xl max-w-2xl max-h-[90vh] overflow-auto">
            <img src={previewUrl} alt="صورة إثبات التحويل" className="max-w-full rounded-xl" />
          </div>
        </div>
      )}

      {/* New Receipt Modal */}
      {showReceiptModal && (
        <PanelDialog ariaLabelledBy="finance-receipt-title" onClose={() => setShowReceiptModal(false)} panelClassName="w-full max-w-md">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setBusy(true);
              try {
                const supabase = createClient();
                let proofUrl: string | null = null;
                if (recProof) {
                  const ext = recProof.name.split(".").pop() || "jpg";
                  const p = `proofs/${Date.now()}.${ext}`;
                  const { error } = await supabase.storage.from("erp-documents").upload(p, recProof);
                  if (error) throw new Error(`فشل رفع صورة الإيصال: ${error.message}`);
                  proofUrl = p;
                }
                const m = paymentMethods.find((x) => x.id === recMethodId);
                const recRes = await createReceiptVoucherAction({
                  organization_id: organizationId,
                  cashbox_id: m?.cashbox_id || cashboxes[0]?.id,
                  customer_id: recCustId || null,
                  payment_method_id: m?.id || null,
                  receipt_date: new Date().toISOString().slice(0, 10),
                  amount: recAmount,
                  payment_method: m?.code || "CASH",
                  proof_image_url: proofUrl,
                  requires_verification: Boolean(m?.requires_verification),
                  notes: recNotes,
                });
                if (!recRes.success) { alert(recRes.message); return; }
                setShowReceiptModal(false);
                await loadFinance();
              } catch (err: any) { alert(err.message); }
              finally { setBusy(false); }
            }}
            className="max-h-[calc(100dvh-2rem)] w-full space-y-3 overflow-y-auto rounded-2xl bg-white p-6 text-xs shadow-2xl"
          >
            <h3 id="finance-receipt-title" className="font-extrabold text-base">سند قبض نقدي / تحويل</h3>
            <div>
              <label className="block font-bold mb-1">العميل</label>
              <select value={recCustId} onChange={(e) => setRecCustId(e.target.value)} className="w-full h-9 px-2 border rounded-lg font-bold">
                {customers.map((c) => <option key={c.id} value={c.id}>{c.name_ar}</option>)}
              </select>
            </div>
            <div>
              <label className="block font-bold mb-1">طريقة الدفع</label>
              <select value={recMethodId} onChange={(e) => setRecMethodId(e.target.value)} className="w-full h-9 px-2 border rounded-lg font-bold">
                {paymentMethods.map((m) => <option key={m.id} value={m.id}>{m.name_ar}</option>)}
              </select>
            </div>
            <div>
              <label htmlFor="finance-receipt-amount" className="block font-bold mb-1">المبلغ *</label>
              <NumericInput id="finance-receipt-amount" min="0.01" step="0.01" required value={roundMoney(recAmount)} onChange={(e) => setRecAmount(roundMoney(e.target.value))} className="w-full h-9 px-2 border rounded-lg font-black" />
            </div>
            <div>
              <label htmlFor="finance-receipt-proof" className="block font-bold mb-1">صورة التحويل / الإيصال</label>
              <input
                id="finance-receipt-proof"
                type="file"
                accept="image/*"
                onChange={(e) => setRecProof(e.target.files?.[0] || null)}
                className="sr-only"
              />
              <label htmlFor="finance-receipt-proof" className="flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-lg border border-border bg-white px-3 text-xs font-bold text-foreground hover:bg-gray-50">
                <Upload className="h-4 w-4" aria-hidden="true" />
                <span>{recProof ? recProof.name : "اختر صورة الإيصال"}</span>
              </label>
            </div>
            <div>
              <label className="block font-bold mb-1">بيان</label>
              <input value={recNotes} onChange={(e) => setRecNotes(e.target.value)} className="w-full h-9 px-2 border rounded-lg" />
            </div>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => setShowReceiptModal(false)}>إلغاء</Button>
              <Button type="submit" disabled={busy}>حفظ السند</Button>
            </div>
          </form>
        </PanelDialog>
      )}

      {/* Payment to Supplier Modal */}
      {showPayModal && (
        <PanelDialog ariaLabelledBy="finance-payment-title" onClose={() => setShowPayModal(false)} panelClassName="w-full max-w-md">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setBusy(true);
              try {
                const selectedBox = cashboxes.find((b) => b.id === payBoxId);
                const res = await createPaymentVoucherAction({
                  organization_id: organizationId,
                  cashbox_id: payBoxId,
                  supplier_id: paySupId,
                  payment_date: new Date().toISOString().slice(0, 10),
                  amount: payAmount,
                  payment_method: selectedBox?.type === "BANK" ? "BANK_TRANSFER" : "CASH",
                  direction: payDirection,
                  notes: payNotes || (payDirection === "REFUND" ? "استرداد مبلغ من المورد" : "سداد مستحقات مورد"),
                });
                if (!res.success) throw new Error(res.message);
                setShowPayModal(false);
                setPayAmount(0);
                setPayNotes("");
                await loadFinance();
                alert(payDirection === "REFUND"
                  ? `تم تسجيل سند استرداد من المورد (${res.paymentNumber}) بنجاح.`
                  : `تم تسجيل سند صرف للمورد (${res.paymentNumber}) بنجاح.`);
              } catch (err: any) { alert(err.message || "تعذر حفظ سند المورد."); }
              finally { setBusy(false); }
            }}
            className="max-h-[calc(100dvh-2rem)] w-full space-y-3 overflow-y-auto rounded-2xl bg-white p-6 text-xs shadow-2xl"
          >
            <h3 id="finance-payment-title" className="font-extrabold text-base">
              {payDirection === "REFUND" ? "سند استرداد مبلغ من مورد (وارد)" : "سند صرف دفعة لمورد (خارج)"}
            </h3>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setPayDirection("PAYMENT")}
                className={`h-9 rounded-lg border font-bold ${payDirection === "PAYMENT" ? "border-brand bg-brand text-white" : "border-border bg-gray-50"}`}
              >
                دفع لمورد (صرف)
              </button>
              <button
                type="button"
                onClick={() => setPayDirection("REFUND")}
                className={`h-9 rounded-lg border font-bold ${payDirection === "REFUND" ? "border-emerald-700 bg-emerald-700 text-white" : "border-border bg-gray-50"}`}
              >
                استرداد من مورد (قبض)
              </button>
            </div>
            <div>
              <label className="block font-bold mb-1">المورد</label>
              <select value={paySupId} onChange={(e) => setPaySupId(e.target.value)} className="w-full h-9 px-2 border rounded-lg font-bold">
                {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name_ar}</option>)}
              </select>
            </div>
            <div>
              <label className="block font-bold mb-1">{payDirection === "REFUND" ? "إلى خزينة / بنك" : "من خزينة / بنك"}</label>
              <select value={payBoxId} onChange={(e) => setPayBoxId(e.target.value)} className="w-full h-9 px-2 border rounded-lg font-bold">
                {cashboxes.map((b) => {
                  const bal = Number(b.current_balance || 0);
                  const disabled = payDirection === "PAYMENT" && bal <= 0;
                  return (
                    <option key={b.id} value={b.id} disabled={disabled}>
                      {b.name_ar} ({formatCurrency(bal)}){disabled ? " — غير متاح للصرف" : ""}
                    </option>
                  );
                })}
              </select>
              {payDirection === "PAYMENT" && (() => {
                const box = cashboxes.find((b) => b.id === payBoxId);
                const avail = Number(box?.current_balance || 0);
                if (!box || (avail > 0 && payAmount <= avail)) return null;
                return (
                  <p role="alert" className="mt-1.5 rounded-lg border border-rose-300 bg-rose-50 px-2.5 py-1.5 text-[11px] font-bold text-rose-800">
                    رصيد «{box.name_ar}» المتاح ({formatCurrency(avail)}) لا يكفي لصرف مبلغ {formatCurrency(payAmount)}.
                  </p>
                );
              })()}
            </div>
            <div>
              <label htmlFor="finance-payment-amount" className="block font-bold mb-1">المبلغ *</label>
              <NumericInput id="finance-payment-amount" min="0.01" step="0.01" required value={roundMoney(payAmount)} onChange={(e) => setPayAmount(roundMoney(e.target.value))} className="w-full h-9 px-2 border rounded-lg font-black" />
            </div>
            <div>
              <label className="block font-bold mb-1">البيان</label>
              <input required value={payNotes} onChange={(e) => setPayNotes(e.target.value)} placeholder={payDirection === "REFUND" ? "استرداد فائض رصيد أو مرتجع..." : "سداد دفعة فاتورة..."} className="w-full h-9 px-2 border rounded-lg" />
            </div>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => setShowPayModal(false)}>إلغاء</Button>
              <Button
                type="submit"
                disabled={
                  busy ||
                  (payDirection === "PAYMENT" &&
                    (() => {
                      const box = cashboxes.find((b) => b.id === payBoxId);
                      const avail = Number(box?.current_balance || 0);
                      return !box || avail <= 0 || payAmount > avail;
                    })())
                }
              >
                {payDirection === "REFUND" ? "اعتماد الاسترداد" : "اعتماد الصرف"}
              </Button>
            </div>
          </form>
        </PanelDialog>
      )}
    </AppShell>
  );
}
