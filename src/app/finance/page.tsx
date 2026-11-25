"use client";

import React, { useEffect, useState } from "react";
import {
  Wallet,
  CheckCircle2,
  XCircle,
  Clock,
  Image as ImageIcon,
  ArrowDownLeft,
  ArrowUpRight,
  Lock,
} from "lucide-react";
import { AppShell } from "@/components/layout/app-shell";
import { StatCard } from "@/components/ui/stat-card";
import { Button } from "@/components/ui/button";
import { formatCurrency, formatDate } from "@/lib/utils";
import { createClient } from "@/lib/supabase/client";
import {
  verifyReceiptTransferAction,
  closeCashSessionAction,
  createReceiptVoucherAction,
  createPaymentVoucherAction,
} from "@/server/actions/finance";

const ORG_ID = "a0000000-0000-0000-0000-000000000001";

export default function FinancePage() {
  const [activeTab, setActiveTab] = useState<"CASHBOXES" | "PENDING_VERIFICATION" | "LEDGER">("CASHBOXES");
  const [cashboxes, setCashboxes] = useState<any[]>([]);
  const [movements, setMovements] = useState<any[]>([]);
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
  const [payNotes, setPayNotes] = useState("");

  const loadFinance = async () => {
    setLoading(true);
    const supabase = createClient();
    const [
      { data: boxes },
      { data: movs },
      { data: recs },
      { data: custs },
      { data: sups },
      { data: methods },
    ] = await Promise.all([
      supabase.from("cashboxes").select("*").eq("is_active", true).order("name_ar"),
      supabase.from("cash_movements").select("*, cashbox:cashboxes(name_ar)").order("created_at", { ascending: false }).limit(50),
      supabase.from("receipts").select("*, customer:customers(name_ar)").eq("verification_status", "PENDING_REVIEW").order("created_at", { ascending: false }),
      supabase.from("customers").select("id,name_ar").is("parent_customer_id", null).eq("is_active", true),
      supabase.from("suppliers").select("id,name_ar").eq("is_active", true),
      supabase.from("payment_methods").select("*").eq("is_active", true).order("sort_order"),
    ]);

    setCashboxes(boxes || []);
    setMovements(movs || []);
    setPendingReceipts(recs || []);
    setCustomers(custs || []);
    setSuppliers(sups || []);
    setPaymentMethods(methods || []);
    if (boxes?.[0]) setPayBoxId(boxes[0].id);
    if (methods?.[0]) setRecMethodId(methods[0].id);
    if (custs?.[0]) setRecCustId(custs[0].id);
    if (sups?.[0]) setPaySupId(sups[0].id);
    setLoading(false);
  };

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
            <Button variant="secondary" onClick={() => setShowPayModal(true)}>
              <ArrowUpRight className="w-4 h-4" />
              <span>سند صرف لمورد</span>
            </Button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <StatCard title="إجمالي الأرصدة النقدية والبنكية" value={formatCurrency(totalCash)} icon={<Wallet className="w-5 h-5 text-brand" />} />
          <StatCard title="تحويلات مصورة بانتظار المراجعة" value={pendingReceipts.length} subtitle="لم تُضف للخزينة بعد" icon={<Clock className="w-5 h-5 text-amber-600" />} />
          <StatCard title="حسابات الخزائن والبنوك" value={cashboxes.length} icon={<Wallet className="w-5 h-5 text-blue-600" />} />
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
                <Button
                  size="sm"
                  variant="outline"
                  onClick={async () => {
                    const actualStr = prompt(`جرد وإغلاق وردية (${box.name_ar})\nالرصيد المسجل: ${box.current_balance}\nاكتب الرصيد الفعلي المعدود الآن:`);
                    if (actualStr === null) return;
                    await closeCashSessionAction({
                      organization_id: ORG_ID,
                      cashbox_id: box.id,
                      expected_cash: Number(box.current_balance),
                      actual_cash_counted: Number(actualStr),
                      notes: "إغلاق ومطابقة وردية",
                    });
                    alert("تم تسجيل إغلاق الوردية بنجاح");
                  }}
                >
                  <Lock className="w-3.5 h-3.5" />
                  <span>جرد وإغلاق وردية</span>
                </Button>
              </div>
            ))}
          </div>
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
                        await verifyReceiptTransferAction({ receiptId: r.id, decision: "APPROVED" });
                        await loadFinance();
                      } finally { setBusy(false); }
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
                        await verifyReceiptTransferAction({ receiptId: r.id, decision: "REJECTED", reviewNote: note });
                        await loadFinance();
                      } finally { setBusy(false); }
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
                </tr>
              </thead>
              <tbody className="divide-y">
                {loading ? <tr><td colSpan={5} className="p-6 text-center">جاري التحميل...</td></tr> : movements.map((m) => (
                  <tr key={m.id}>
                    <td className="p-3">{formatDate(m.created_at)}</td>
                    <td className="p-3 font-bold">{m.cashbox?.name_ar}</td>
                    <td className="p-3">{m.movement_type === "RECEIPT" ? "قبض (+)" : "صرف (-)"}</td>
                    <td className="p-3">{m.notes}</td>
                    <td className={`p-3 text-left font-black ${m.movement_type === "RECEIPT" ? "text-emerald-700" : "text-rose-600"}`}>
                      {formatCurrency(Number(m.amount))}
                    </td>
                  </tr>
                ))}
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
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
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
                  await supabase.storage.from("erp-documents").upload(p, recProof);
                  proofUrl = p;
                }
                const m = paymentMethods.find((x) => x.id === recMethodId);
                await createReceiptVoucherAction({
                  organization_id: ORG_ID,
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
                setShowReceiptModal(false);
                await loadFinance();
              } catch (err: any) { alert(err.message); }
              finally { setBusy(false); }
            }}
            className="bg-white rounded-2xl p-6 max-w-md w-full space-y-3 text-xs"
          >
            <h3 className="font-extrabold text-base">سند قبض نقدي / تحويل</h3>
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
              <label className="block font-bold mb-1">المبلغ</label>
              <input type="number" step="0.01" required value={recAmount} onChange={(e) => setRecAmount(Number(e.target.value))} className="w-full h-9 px-2 border rounded-lg font-black" />
            </div>
            <div>
              <label className="block font-bold mb-1">صورة التحويل / الإيصال</label>
              <input type="file" accept="image/*" onChange={(e) => setRecProof(e.target.files?.[0] || null)} className="w-full" />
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
        </div>
      )}

      {/* Payment to Supplier Modal */}
      {showPayModal && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setBusy(true);
              try {
                await createPaymentVoucherAction({
                  organization_id: ORG_ID,
                  cashbox_id: payBoxId,
                  supplier_id: paySupId || null,
                  payment_date: new Date().toISOString().slice(0, 10),
                  amount: payAmount,
                  payment_method: "CASH",
                  notes: payNotes || "سداد مستحقات مورد",
                });
                setShowPayModal(false);
                await loadFinance();
              } catch (err: any) { alert(err.message); }
              finally { setBusy(false); }
            }}
            className="bg-white rounded-2xl p-6 max-w-md w-full space-y-3 text-xs"
          >
            <h3 className="font-extrabold text-base">سند صرف دفعة لمورد</h3>
            <div>
              <label className="block font-bold mb-1">المورد</label>
              <select value={paySupId} onChange={(e) => setPaySupId(e.target.value)} className="w-full h-9 px-2 border rounded-lg font-bold">
                {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name_ar}</option>)}
              </select>
            </div>
            <div>
              <label className="block font-bold mb-1">من خزينة / بنك</label>
              <select value={payBoxId} onChange={(e) => setPayBoxId(e.target.value)} className="w-full h-9 px-2 border rounded-lg font-bold">
                {cashboxes.map((b) => <option key={b.id} value={b.id}>{b.name_ar} ({formatCurrency(Number(b.current_balance))})</option>)}
              </select>
            </div>
            <div>
              <label className="block font-bold mb-1">المبلغ</label>
              <input type="number" step="0.01" required value={payAmount} onChange={(e) => setPayAmount(Number(e.target.value))} className="w-full h-9 px-2 border rounded-lg font-black" />
            </div>
            <div>
              <label className="block font-bold mb-1">البيان</label>
              <input required value={payNotes} onChange={(e) => setPayNotes(e.target.value)} placeholder="سداد دفعة فاتورة..." className="w-full h-9 px-2 border rounded-lg" />
            </div>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => setShowPayModal(false)}>إلغاء</Button>
              <Button type="submit" disabled={busy}>اعتماد الصرف</Button>
            </div>
          </form>
        </div>
      )}
    </AppShell>
  );
}
