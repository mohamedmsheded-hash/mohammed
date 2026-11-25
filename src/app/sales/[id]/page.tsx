"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import {
  Printer,
  ArrowRight,
  Building2,
  Edit3,
  MessageCircle,
  Wallet,
  CheckCircle2,
  XCircle,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { QrCodeSvg } from "@/components/ui/qr-code";
import { formatCurrency, formatDate } from "@/lib/utils";
import { buildWhatsAppUrl, formatInvoiceWhatsAppMessage } from "@/lib/whatsapp";
import { createClient } from "@/lib/supabase/client";
import { createReceiptVoucherAction } from "@/server/actions/finance";
import { approveSalesInvoice, cancelSalesInvoiceAction } from "@/server/actions/sales";

export default function InvoiceDetailPrintPage() {
  const params = useParams();
  const invoiceId = params?.id as string;
  const [printMode, setPrintMode] = useState<"A4" | "A5" | "THERMAL">("A4");
  const [invoice, setInvoice] = useState<any>(null);
  const [org, setOrg] = useState<any>(null);
  const [receipts, setReceipts] = useState<any[]>([]);
  const [cashboxes, setCashboxes] = useState<any[]>([]);
  const [paymentMethods, setPaymentMethods] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);

  const [showPayModal, setShowPayModal] = useState(false);
  const [payAmount, setPayAmount] = useState(0);
  const [payMethodId, setPayMethodId] = useState("");
  const [proofFile, setProofFile] = useState<File | null>(null);
  const [payNote, setPayNote] = useState("");
  const [busy, setBusy] = useState(false);

  const loadInvoice = async () => {
    setLoading(true);
    const supabase = createClient();

    const [{ data: inv }, { data: orgData }, { data: recData }, { data: boxes }, { data: methods }] =
      await Promise.all([
        supabase
          .from("sales_invoices")
          .select(
            "*, customer:customers!sales_invoices_customer_id_fkey(id,name_ar,phone,tax_id,address), sub_customer:customers!sales_invoices_sub_customer_id_fkey(id,name_ar,phone), warehouse:warehouses(name_ar), lines:sales_invoice_lines(*, unit:units(name_ar))"
          )
          .eq("id", invoiceId)
          .single(),
        supabase.from("organizations").select("*").single(),
        supabase.from("receipts").select("*").eq("sales_invoice_id", invoiceId).order("created_at", { ascending: false }),
        supabase.from("cashboxes").select("id,name_ar,type").eq("is_active", true),
        supabase.from("payment_methods").select("*").eq("is_active", true).order("sort_order"),
      ]);

    if (inv) {
      inv.lines = (inv.lines || []).filter((l: any) => !l.is_superseded);
      setInvoice(inv);
      setPayAmount(Math.max(0, Number(inv.remaining_balance || 0)));
    }
    setOrg(orgData);
    setReceipts(recData || []);
    setCashboxes(boxes || []);
    setPaymentMethods(methods || []);
    if (methods?.[0]) setPayMethodId(methods[0].id);
    setLoading(false);
  };

  useEffect(() => {
    if (invoiceId) void loadInvoice();
  }, [invoiceId]);

  const handleIssuePartialReceipt = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!invoice || payAmount <= 0) return;
    setBusy(true);
    try {
      const supabase = createClient();
      let proofUrl: string | null = null;
      if (proofFile) {
        const ext = proofFile.name.split(".").pop() || "jpg";
        const path = `proofs/${Date.now()}.${ext}`;
        const { error } = await supabase.storage.from("erp-documents").upload(path, proofFile);
        if (error) throw error;
        proofUrl = path;
      }

      const method = paymentMethods.find((m) => m.id === payMethodId);
      await createReceiptVoucherAction({
        organization_id: invoice.organization_id,
        cashbox_id: method?.cashbox_id || cashboxes[0]?.id,
        customer_id: invoice.customer_id,
        sales_invoice_id: invoice.id,
        payment_method_id: method?.id || null,
        receipt_date: new Date().toISOString().slice(0, 10),
        amount: payAmount,
        payment_method: method?.code || "CASH",
        proof_image_url: proofUrl,
        requires_verification: Boolean(method?.requires_verification),
        total_required_snapshot: Number(invoice.total_amount),
        previously_paid_snapshot: Number(invoice.paid_amount),
        notes: payNote || `دفعة سداد لفاتورة رقم ${invoice.invoice_number}`,
      });

      setShowPayModal(false);
      await loadInvoice();
      alert("تم إصدار إيصال الاستلام بنجاح!");
    } catch (err: any) {
      alert(err.message);
    } finally {
      setBusy(false);
    }
  };

  const handleShareWhatsApp = () => {
    if (!invoice) return;
    const customerDisplay =
      invoice.print_customer_mode === "PARENT_ONLY" || !invoice.sub_customer
        ? invoice.customer?.name_ar || "عميل نقدي"
        : `${invoice.customer?.name_ar} (المستلم: ${invoice.sub_customer?.name_ar})`;

    const msg = formatInvoiceWhatsAppMessage({
      orgName: org?.name_ar,
      docTypeLabel: "فاتورة مبيعات",
      docNumber: invoice.invoice_number,
      customerName: customerDisplay,
      date: invoice.invoice_date,
      totalAmount: Number(invoice.total_amount),
      paidAmount: Number(invoice.paid_amount),
      remainingAmount: Number(invoice.remaining_balance),
      qrLink: typeof window !== "undefined" ? window.location.href : "",
    });
    window.open(buildWhatsAppUrl(invoice.customer?.phone, msg), "_blank");
  };

  if (loading) {
    return <div className="min-h-screen flex items-center justify-center text-sm font-bold">جاري تحميل بيانات الفاتورة...</div>;
  }
  if (!invoice) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center gap-3">
        <p className="font-bold text-rose-600">الفاتورة غير موجودة</p>
        <Link href="/sales"><Button>العودة للمبيعات</Button></Link>
      </div>
    );
  }

  const displayCustomerName =
    invoice.print_customer_mode === "PARENT_ONLY" || !invoice.sub_customer
      ? invoice.customer?.name_ar || "عميل نقدي عام"
      : `${invoice.customer?.name_ar || "عميل"} — المستلم: ${invoice.sub_customer?.name_ar}`;

  const qrValue =
    typeof window !== "undefined" ? `${window.location.origin}/sales/${invoice.id}` : `/sales/${invoice.id}`;

  return (
    <div className="min-h-screen bg-gray-100 p-4 md:p-8 print:p-0 print:bg-white text-gray-900">
      {/* Toolbar */}
      <div className="max-w-4xl mx-auto mb-6 flex flex-wrap items-center justify-between gap-3 print:hidden bg-white p-4 rounded-xl border border-gray-200 shadow-xs">
        <Link href="/sales" className="flex items-center gap-1.5 text-xs font-bold text-gray-600 hover:text-gray-900">
          <ArrowRight className="w-4 h-4" />
          <span>العودة للفواتير</span>
        </Link>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex bg-gray-100 p-1 rounded-lg text-xs font-semibold">
            {(["A4", "A5", "THERMAL"] as const).map((m) => (
              <button
                key={m}
                onClick={() => setPrintMode(m)}
                className={`px-3 py-1 rounded-md transition-all ${
                  printMode === m ? "bg-white text-gray-900 shadow-xs" : "text-gray-600"
                }`}
              >
                {m === "A4" ? "ورق A4" : m === "A5" ? "نصف A5" : "ريسيت 80 مم"}
              </button>
            ))}
          </div>

          {invoice.status === "DRAFT" && (
            <Button
              size="sm"
              variant="default"
              onClick={async () => {
                await approveSalesInvoice(invoice.id);
                await loadInvoice();
              }}
            >
              <CheckCircle2 className="w-4 h-4" />
              <span>اعتماد الآن</span>
            </Button>
          )}

          {invoice.status !== "CANCELLED" && (
            <>
              <Link href={`/sales/${invoice.id}/edit`}>
                <Button size="sm" variant="soft">
                  <Edit3 className="w-4 h-4" />
                  <span>تعديل الفاتورة</span>
                </Button>
              </Link>
              {Number(invoice.remaining_balance) > 0 && (
                <Button size="sm" variant="dark" onClick={() => setShowPayModal(true)}>
                  <Wallet className="w-4 h-4" />
                  <span>إيصال دفعة</span>
                </Button>
              )}
              <Button
                size="sm"
                variant="destructive"
                onClick={async () => {
                  const r = prompt("سبب الإلغاء:");
                  if (r) {
                    await cancelSalesInvoiceAction({ invoiceId: invoice.id, reason: r, refundCash: false });
                    await loadInvoice();
                  }
                }}
              >
                <XCircle className="w-4 h-4" />
                <span>إلغاء</span>
              </Button>
            </>
          )}

          <Button size="sm" variant="secondary" onClick={handleShareWhatsApp}>
            <MessageCircle className="w-4 h-4 text-emerald-600" />
            <span>واتساب</span>
          </Button>

          <Button size="sm" variant="default" onClick={() => window.print()}>
            <Printer className="w-4 h-4" />
            <span>طباعة</span>
          </Button>
        </div>
      </div>

      {/* Document Sheet */}
      {printMode === "THERMAL" ? (
        <div className="max-w-[320px] mx-auto bg-white p-4 border border-gray-300 shadow-lg text-[11px] font-sans space-y-2.5">
          <div className="text-center border-b border-dashed border-gray-400 pb-2">
            <h2 className="font-black text-sm">{org?.name_ar || "شركه شديد لتجارة مواد البناء"}</h2>
            <p className="text-gray-600">{org?.settings?.address}</p>
            <p className="font-bold">هاتف: {org?.settings?.hotline}</p>
          </div>
          <div className="space-y-1 border-b border-dashed border-gray-400 pb-2">
            <div><strong>فاتورة:</strong> {invoice.invoice_number}</div>
            <div><strong>التاريخ:</strong> {formatDate(invoice.invoice_date)}</div>
            <div><strong>العميل:</strong> {displayCustomerName}</div>
            <div><strong>الحالة:</strong> {invoice.status}</div>
          </div>
          <table className="w-full text-right">
            <thead>
              <tr className="border-b border-gray-400">
                <th className="py-1">الصنف</th>
                <th className="py-1 text-center">الكمية</th>
                <th className="py-1 text-left">الإجمالي</th>
              </tr>
            </thead>
            <tbody>
              {invoice.lines.map((l: any) => (
                <tr key={l.id} className="border-b border-gray-200">
                  <td className="py-1">
                    {l.product_name_snap}
                    {l.bars_count ? <span className="block text-[9px] text-gray-500">({l.bars_count} سيخ)</span> : null}
                  </td>
                  <td className="py-1 text-center">{l.entered_quantity} {l.unit?.name_ar}</td>
                  <td className="py-1 text-left font-bold">{formatCurrency(Number(l.total_line_amount))}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="space-y-1 border-t border-dashed border-gray-400 pt-2 font-bold">
            <div className="flex justify-between"><span>الإجمالي:</span><span>{formatCurrency(Number(invoice.total_amount))}</span></div>
            <div className="flex justify-between"><span>المدفوع:</span><span>{formatCurrency(Number(invoice.paid_amount))}</span></div>
            <div className="flex justify-between"><span>المتبقي:</span><span>{formatCurrency(Number(invoice.remaining_balance))}</span></div>
          </div>
          <div className="flex flex-col items-center pt-2 border-t border-dashed border-gray-400">
            <QrCodeSvg value={qrValue} size={96} />
            <span className="text-[9px] text-gray-500 mt-1">امسح الكود لمراجعة الفاتورة</span>
          </div>
        </div>
      ) : (
        <div className={`${printMode === "A5" ? "max-w-2xl" : "max-w-4xl"} mx-auto bg-white p-8 rounded-2xl border border-gray-200 shadow-lg print:border-none print:shadow-none print:p-4`}>
          {/* Header */}
          <div className="flex items-start justify-between border-b-2 border-brand pb-5 mb-6">
            <div>
              <div className="flex items-center gap-3">
                <div className="w-11 h-11 rounded-xl bg-brand text-white flex items-center justify-center font-black text-xl">ش</div>
                <div>
                  <h1 className="text-xl font-black text-gray-900">{org?.name_ar || "شركه شديد لتجارة مواد البناء"}</h1>
                  <p className="text-xs text-gray-500">{org?.settings?.address} | هاتف: {org?.settings?.hotline}</p>
                </div>
              </div>
              {org?.commercial_reg && (
                <p className="text-[11px] text-gray-500 mt-2">سجل تجاري: {org.commercial_reg} | بطاقة ضريبية: {org.tax_number}</p>
              )}
            </div>

            <div className="flex items-center gap-4">
              <div className="text-left">
                <span className="text-xs font-extrabold text-brand block">فاتورة مبيعات</span>
                <strong className="text-lg font-black block">{invoice.invoice_number}</strong>
                <span className="text-xs text-gray-500 block">التاريخ: {formatDate(invoice.invoice_date)}</span>
              </div>
              <QrCodeSvg value={qrValue} size={78} />
            </div>
          </div>

          {invoice.status === "CANCELLED" && (
            <div className="mb-4 p-3 bg-rose-50 border border-rose-200 rounded-xl text-rose-800 text-xs font-bold">
              ⚠️ هذه الفاتورة ملغاة — السبب: {invoice.cancel_reason || "-"}
            </div>
          )}

          {/* Customer & Warehouse Info */}
          <div className="grid grid-cols-2 gap-4 bg-gray-50 p-4 rounded-xl border border-gray-200 mb-6 text-xs">
            <div className="space-y-1">
              <div><strong className="text-gray-500">العميل:</strong> <span className="font-bold">{displayCustomerName}</span></div>
              <div><strong className="text-gray-500">الهاتف:</strong> {invoice.customer?.phone || "-"}</div>
              <div><strong className="text-gray-500">العنوان:</strong> {invoice.customer?.address || "-"}</div>
            </div>
            <div className="space-y-1">
              <div><strong className="text-gray-500">المخزن الصادر:</strong> {invoice.warehouse?.name_ar}</div>
              <div><strong className="text-gray-500">نوع الدفع:</strong> {invoice.payment_type}</div>
              <div><strong className="text-gray-500">الحالة:</strong> {invoice.status}</div>
            </div>
          </div>

          {/* Lines Table */}
          <table className="w-full text-right text-xs border-collapse mb-6">
            <thead>
              <tr className="bg-nav text-white">
                <th className="p-2.5 rounded-tr-lg">#</th>
                <th className="p-2.5">الصنف والمواصفات</th>
                <th className="p-2.5 text-center">الكمية / الوحدة</th>
                <th className="p-2.5 text-center">الأسياخ / الوزن</th>
                <th className="p-2.5 text-center">السعر</th>
                <th className="p-2.5 text-left rounded-tl-lg">الإجمالي</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-200 border border-gray-200">
              {invoice.lines.map((l: any, idx: number) => (
                <tr key={l.id}>
                  <td className="p-2.5 font-bold text-gray-500">{idx + 1}</td>
                  <td className="p-2.5 font-bold">
                    {l.product_name_snap}
                    {l.scrap_reason && <span className="block text-[10px] text-amber-700">ملاحظة التالف: {l.scrap_reason}</span>}
                  </td>
                  <td className="p-2.5 text-center font-bold">{l.entered_quantity} {l.unit?.name_ar}</td>
                  <td className="p-2.5 text-center text-[11px] text-gray-600">
                    {l.bars_count ? `${l.bars_count} سيخ` : ""}
                    {l.bars_count && l.weight_kg ? " / " : ""}
                    {l.weight_kg ? `${l.weight_kg} كجم` : ""}
                    {!l.bars_count && !l.weight_kg && "-"}
                  </td>
                  <td className="p-2.5 text-center">{formatCurrency(Number(l.unit_price_snap))}</td>
                  <td className="p-2.5 text-left font-black">{formatCurrency(Number(l.total_line_amount))}</td>
                </tr>
              ))}
            </tbody>
          </table>

          {/* Summary Box */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6 items-start">
            <div className="space-y-2 text-xs">
              <div className="p-3 bg-gray-50 rounded-xl border border-gray-200">
                <strong className="block mb-1">ملاحظات:</strong>
                <p className="text-gray-600">{invoice.notes || "لا توجد ملاحظات"}</p>
              </div>
              {receipts.length > 0 && (
                <div className="p-3 bg-emerald-50/50 rounded-xl border border-emerald-200">
                  <strong className="block mb-1 text-emerald-900">إيصالات السداد المرتبطة:</strong>
                  {receipts.map((r) => (
                    <div key={r.id} className="flex justify-between py-0.5 text-[11px]">
                      <span>{r.receipt_number} ({r.payment_method}) {r.verification_status === "PENDING_REVIEW" ? "⏳ قيد المراجعة" : ""}</span>
                      <strong className="text-emerald-800">{formatCurrency(Number(r.amount))}</strong>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="bg-gray-50 p-4 rounded-xl border border-gray-200 space-y-2 text-xs">
              <div className="flex justify-between"><span>المجموع الفرعي:</span><strong>{formatCurrency(Number(invoice.subtotal))}</strong></div>
              <div className="flex justify-between"><span>الخصم:</span><strong>{formatCurrency(Number(invoice.discount_amount))}</strong></div>
              <div className="flex justify-between"><span>النولون والمشال:</span><strong>{formatCurrency(Number(invoice.freight_charge))}</strong></div>
              <div className="flex justify-between text-base font-black border-t border-gray-300 pt-2 text-brand">
                <span>الإجمالي النهائي:</span>
                <span>{formatCurrency(Number(invoice.total_amount))}</span>
              </div>
              <div className="flex justify-between text-emerald-700 font-bold">
                <span>إجمالي المدفوع:</span>
                <span>{formatCurrency(Number(invoice.paid_amount))}</span>
              </div>
              <div className="flex justify-between text-rose-600 font-bold">
                <span>الرصيد المتبقي:</span>
                <span>{formatCurrency(Number(invoice.remaining_balance))}</span>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Partial/Full Payment Receipt Modal */}
      {showPayModal && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4 print:hidden">
          <form onSubmit={handleIssuePartialReceipt} className="bg-white rounded-2xl p-6 max-w-md w-full space-y-4 shadow-2xl">
            <h3 className="text-base font-extrabold">إصدار إيصال استلام دفعة (جزئي / كلي)</h3>
            <div className="p-3 bg-gray-50 rounded-xl text-xs space-y-1">
              <div>إجمالي الفاتورة: <strong>{formatCurrency(Number(invoice.total_amount))}</strong></div>
              <div>المدفوع سابقاً: <strong>{formatCurrency(Number(invoice.paid_amount))}</strong></div>
              <div>المتبقي الحالي: <strong className="text-rose-600">{formatCurrency(Number(invoice.remaining_balance))}</strong></div>
            </div>
            <div>
              <label className="block text-xs font-bold mb-1">المبلغ المدفوع الآن</label>
              <input
                type="number"
                step="0.01"
                max={Number(invoice.remaining_balance)}
                required
                value={payAmount}
                onChange={(e) => setPayAmount(Number(e.target.value))}
                className="w-full h-10 px-3 border rounded-lg font-extrabold"
              />
            </div>
            <div>
              <label className="block text-xs font-bold mb-1">طريقة الدفع</label>
              <select
                value={payMethodId}
                onChange={(e) => setPayMethodId(e.target.value)}
                className="w-full h-10 px-3 border rounded-lg text-xs font-bold"
              >
                {paymentMethods.map((m) => (
                  <option key={m.id} value={m.id}>{m.name_ar}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-bold mb-1">صورة التحويل / الإيصال (اختياري)</label>
              <input type="file" accept="image/*" onChange={(e) => setProofFile(e.target.files?.[0] || null)} className="text-xs w-full" />
            </div>
            <div>
              <label className="block text-xs font-bold mb-1">ملاحظات</label>
              <input type="text" value={payNote} onChange={(e) => setPayNote(e.target.value)} className="w-full h-9 px-3 border rounded-lg text-xs" />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="outline" onClick={() => setShowPayModal(false)}>إلغاء</Button>
              <Button type="submit" disabled={busy}>{busy ? "جاري الحفظ..." : "إصدار الإيصال"}</Button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
