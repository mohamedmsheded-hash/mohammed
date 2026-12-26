"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import {
  Printer,
  ArrowRight,
  Building2,
  MessageCircle,
  Wallet,
  CheckCircle2,
  XCircle,
  RotateCcw,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { NumericInput } from "@/components/ui/numeric-input";
import { PanelDialog } from "@/components/ui/panel-dialog";
import { QrCodeSvg } from "@/components/ui/qr-code";
import { formatCurrency, formatDate, formatUnitLabel, roundMoney } from "@/lib/utils";
import { normalizeCompanyName, translatePaymentMethod } from "@/lib/arabic";
import { computeInvoiceReturnSummary } from "@/lib/invoice-status";
import { buildWhatsAppUrl, formatInvoiceWhatsAppMessage } from "@/lib/whatsapp";
import { createClient } from "@/lib/supabase/client";
import { useRealtimeRefresh } from "@/lib/supabase/realtime";
import { createReceiptVoucherAction } from "@/server/actions/finance";
import { approveSalesInvoice, cancelSalesInvoiceAction } from "@/server/actions/sales";
import { remainingReturnableQuantity } from "@/lib/sales-quantity";

const PRODUCTION_APP_URL = "https://construction-store-erp.vercel.app";

export default function InvoiceDetailPrintPage() {
  const params = useParams();
  const invoiceId = params?.id as string;
  const [printMode, setPrintMode] = useState<"A4" | "A5" | "THERMAL">("A4");
  const [invoice, setInvoice] = useState<any>(null);
  const [org, setOrg] = useState<any>(null);
  const [receipts, setReceipts] = useState<any[]>([]);
  const [salesReturns, setSalesReturns] = useState<any[]>([]);
  const [cashboxes, setCashboxes] = useState<any[]>([]);
  const [paymentMethods, setPaymentMethods] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [actionError, setActionError] = useState("");
  const [actionSuccess, setActionSuccess] = useState("");

  const [showPayModal, setShowPayModal] = useState(false);
  const [showCancelDialog, setShowCancelDialog] = useState(false);
  const [cancelReason, setCancelReason] = useState("");
  const [cancelLoading, setCancelLoading] = useState(false);

  const [payAmount, setPayAmount] = useState(0);
  const [payMethodId, setPayMethodId] = useState("");
  const [proofFile, setProofFile] = useState<File | null>(null);
  const [payNote, setPayNote] = useState("");
  const [busy, setBusy] = useState(false);

  const loadInvoice = async (silent = true) => {
    if (!silent) setLoading(true);
    setLoadError("");
    const supabase = createClient();
    let timeoutId: number | undefined;

    try {
      const timeout = new Promise<never>((_, reject) =>
        timeoutId = window.setTimeout(() => reject(new Error("انتهت مهلة تحميل بيانات الفاتورة. تحقق من الاتصال واضغط إعادة المحاولة.")), 25000)
      );
      const queries = Promise.all([
        supabase
          .from("sales_invoices")
          .select("*")
          .eq("id", invoiceId)
          .single(),
        supabase
          .from("sales_invoice_lines")
          .select("id,product_name_snap,size_label_snap,entered_quantity,unit_name_snap,unit_price_snap,total_line_amount,vat_amount,vat_rate_snap,bars_count,weight_kg,line_notes,scrap_reason,is_superseded, unit:units(code,name_ar)")
          .eq("sales_invoice_id", invoiceId)
          .order("id"),
        supabase.from("organizations").select("id,name_ar,tax_number,commercial_reg,settings").limit(1).maybeSingle(),
        supabase.from("receipts").select("id,receipt_number,amount,payment_method,verification_status,created_at").eq("sales_invoice_id", invoiceId).order("created_at", { ascending: false }),
        supabase.from("sales_returns").select("id,return_number,return_date,total_refund_amount,debt_reduction_amount,credit_added_amount,refund_method,status,void_reason,voided_at,lines:sales_return_lines(original_line_id,returned_quantity,total_refund,reversal_of_line_id)").eq("original_invoice_id", invoiceId).order("return_date", { ascending: false }),
        supabase.from("cashboxes").select("id,name_ar,type").eq("is_active", true),
        supabase.from("payment_methods").select("id,code,name_ar,cashbox_id,requires_verification,sort_order").eq("is_active", true).order("sort_order"),
      ]);

      const results = await Promise.race([queries, timeout]);
      const queryError = results.find((result) => result.error)?.error;
      if (queryError) {
        throw new Error("تعذر تحميل بيانات الفاتورة أو أحد تفاصيلها. تحقق من صلاحيات الحساب ثم أعد المحاولة.");
      }
      const [{ data: inv }, { data: lineData }, { data: orgData }, { data: recData }, { data: returnData }, { data: boxes }, { data: methods }] = results;
      if (!inv) throw new Error("لم يتم العثور على الفاتورة المطلوبة. تحقق من الرابط ثم أعد المحاولة.");

      inv.lines = (lineData || []).filter((line: any) => !line.is_superseded);
      const loadedSummary = computeInvoiceReturnSummary({
        status: inv.status,
        total_amount: inv.total_amount,
        paid_amount: inv.paid_amount,
        salesReturns: returnData || [],
      });
      setInvoice(inv);
      setPayAmount(roundMoney(loadedSummary.netRemainingDue));
      setOrg(orgData);
      setReceipts(recData || []);
      setSalesReturns(returnData || []);
      setCashboxes(boxes || []);
      setPaymentMethods(methods || []);
      if (methods?.[0]) setPayMethodId(methods[0].id);
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : "تعذر تحميل بيانات الفاتورة. اضغط إعادة المحاولة.");
    } finally {
      if (timeoutId !== undefined) window.clearTimeout(timeoutId);
      setLoading(false);
    }
  };

  useRealtimeRefresh(
    ["sales_invoices", "sales_invoice_lines", "receipts", "sales_returns", "sales_return_lines", "organizations", "customers", "warehouses", "cashboxes", "payment_methods"],
    () => loadInvoice(true),
    () => !showPayModal && !busy
  );

  useEffect(() => {
    if (invoiceId) void loadInvoice();
  }, [invoiceId]);

  const handleIssuePartialReceipt = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!invoice || payAmount <= 0) {
      setActionError("أدخل مبلغاً صحيحاً أكبر من صفر.");
      return;
    }
    setActionError("");
    setActionSuccess("");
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
      const recRes = await createReceiptVoucherAction({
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
      if (!recRes.success) {
        setActionError(recRes.message);
        return;
      }

      const currentSummary = computeInvoiceReturnSummary({
        status: invoice.status,
        total_amount: invoice.total_amount,
        paid_amount: invoice.paid_amount,
        salesReturns,
      });
      const nextPaid = roundMoney(Number(invoice.paid_amount || 0) + Number(payAmount));
      const nextRem = Math.max(0, roundMoney(currentSummary.netTotalAfterReturns - nextPaid));
      const msg = recRes.verificationStatus === "PENDING_REVIEW"
        ? `تم تسجيل إيصال الدفع ${recRes.receiptNumber} بقيمة ${formatCurrency(payAmount)} وهو قيد المراجعة.`
        : `تم إصدار إيصال الاستلام ${recRes.receiptNumber} بقيمة ${formatCurrency(payAmount)}. المدفوع الآن: ${formatCurrency(nextPaid)} — المتبقي: ${formatCurrency(nextRem)}.`;

      if (recRes.verificationStatus !== "PENDING_REVIEW") {
        setInvoice((prev: any) => prev ? { ...prev, paid_amount: nextPaid, remaining_balance: nextRem } : prev);
        setPayAmount(roundMoney(nextRem));
      }
      setReceipts((prev) => [{
        id: recRes.voucherId,
        receipt_number: recRes.receiptNumber,
        amount: payAmount,
        payment_method: method?.code || "CASH",
        verification_status: recRes.verificationStatus,
        created_at: new Date().toISOString(),
      }, ...prev]);

      setShowPayModal(false);
      setPayNote("");
      setProofFile(null);
      setActionSuccess(msg);
      alert(msg);
      void loadInvoice(true);
    } catch (err: any) {
      setActionError(err instanceof Error ? err.message : "تعذر إصدار إيصال الاستلام.");
    } finally {
      setBusy(false);
    }
  };

  const handleShareWhatsApp = () => {
    if (!invoice) return;
    const customerDisplay =
      invoice.print_customer_mode === "PARENT_ONLY" || !invoice.sub_customer
        ? invoice.customer_name_snap || invoice.customer?.name_ar || "عميل نقدي"
        : `${invoice.customer_name_snap || invoice.customer?.name_ar} (المستلم: ${invoice.sub_customer_name_snap || invoice.sub_customer?.name_ar})`;

    const currentSummary = computeInvoiceReturnSummary({
      status: invoice.status,
      total_amount: invoice.total_amount,
      paid_amount: invoice.paid_amount,
      salesReturns,
    });
    const msg = formatInvoiceWhatsAppMessage({
      orgName: normalizeCompanyName(org?.name_ar || invoice.organization_name_snap),
      docTypeLabel: "فاتورة مبيعات",
      docNumber: invoice.invoice_number,
      customerName: customerDisplay,
      date: invoice.invoice_date,
      totalAmount: currentSummary.netTotalAfterReturns,
      paidAmount: currentSummary.paidAmount,
      remainingAmount: currentSummary.netRemainingDue,
      qrLink: `${PRODUCTION_APP_URL}/sales/${invoice.id}`,
    });
    window.open(buildWhatsAppUrl(invoice.customer_phone_snap || invoice.customer?.phone, msg), "_blank");
  };

  if (loading) {
    return <div className="min-h-screen flex items-center justify-center text-sm font-bold">جاري تحميل بيانات الفاتورة...</div>;
  }
  if (loadError) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center gap-4 px-4 text-center">
        <p role="alert" className="max-w-md rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 font-bold text-rose-800">{loadError}</p>
        <Button type="button" onClick={() => void loadInvoice(false)}>إعادة المحاولة</Button>
      </div>
    );
  }
  if (!invoice) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center gap-3">
        <p className="font-bold text-rose-600">الفاتورة غير موجودة</p>
        <Link href="/sales"><Button>العودة للمبيعات</Button></Link>
      </div>
    );
  }

  const returnQtyByLine = new Map<string, number>();
  const returnAmtByLine = new Map<string, number>();
  const activeReturns = salesReturns.filter((salesReturn: any) => salesReturn.status !== "VOIDED");
  activeReturns.forEach((salesReturn: any) => {
    (salesReturn.lines || []).forEach((line: any) => {
      if (Number(line.returned_quantity || 0) <= 0 || line.reversal_of_line_id) return;
      returnQtyByLine.set(
        line.original_line_id,
        (returnQtyByLine.get(line.original_line_id) || 0) + Number(line.returned_quantity || 0)
      );
      returnAmtByLine.set(
        line.original_line_id,
        (returnAmtByLine.get(line.original_line_id) || 0) + Number(line.total_refund || 0)
      );
    });
  });

  const {
    totalReturnedAmount,
    totalDebtReducedByReturns,
    totalCreditAddedByReturns,
    creditReturnedAmount,
    cashReturnedAmount,
    netTotalAfterReturns,
    netRemainingDue,
  } = computeInvoiceReturnSummary({
    status: invoice.status,
    total_amount: invoice.total_amount,
    paid_amount: invoice.paid_amount,
    salesReturns,
  });
  const returnSettlementLabel = (() => {
    if (cashReturnedAmount > 0 && creditReturnedAmount > 0) return "رد نقدي + تسوية عميل";
    if (cashReturnedAmount > 0) return "رد نقدي من الخزينة";
    if (totalCreditAddedByReturns > 0 && totalDebtReducedByReturns === 0) return "إضافة رصيد دائن للعميل";
    if (totalCreditAddedByReturns > 0 && totalDebtReducedByReturns > 0) return "خصم من المديونية + رصيد دائن";
    return "خصم من المديونية";
  })();

  const subAccountDisplayName = invoice.sub_customer_name_snap || invoice.sub_customer?.name_ar || "";
  const parentDisplayName = invoice.customer_name_snap || invoice.customer?.name_ar || "عميل نقدي عام";
  const displayCustomerName = subAccountDisplayName
    ? `${parentDisplayName} — الحساب الفرعي: ${subAccountDisplayName}`
    : parentDisplayName;

  const qrValue = `${PRODUCTION_APP_URL}/sales/${invoice.id}`;
  // Single source of truth: prefer live organization identity from Settings, falling back to invoice snapshot.
  const liveSettings = org?.settings || {};
  const snapSettings = invoice.organization_settings_snap || {};
  const organizationSettings = { ...snapSettings, ...liveSettings };
  const organizationName = normalizeCompanyName(org?.name_ar || invoice.organization_name_snap);
  const organizationPhone = String(liveSettings.hotline || liveSettings.phone || liveSettings.mobile || snapSettings.hotline || "").trim();
  const organizationAddress = String(liveSettings.address || snapSettings.address || "").trim();
  const invoiceStatusAr = invoice.status === "APPROVED" ? "معتمدة" : invoice.status === "COMPLETED" ? "مكتملة" : invoice.status === "DRAFT" ? "مسودة" : invoice.status === "CANCELLED" ? "ملغاة" : "غير معروفة";
  const paymentTypeAr = translatePaymentMethod(invoice.payment_type);
  const organizationTaxNumber = org?.tax_number || invoice.organization_tax_number_snap;
  const organizationCommercialReg = org?.commercial_reg || invoice.organization_commercial_reg_snap;
  const hasLineTaxSnapshots = invoice.lines.some((line: any) =>
    Number(line.vat_amount || 0) > 0 || Number(line.vat_rate_snap ?? invoice.vat_rate ?? 14) !== Number(invoice.vat_rate || 14)
  );

  return (
    <div className="min-h-screen bg-gray-100 p-2.5 sm:p-4 md:p-8 print:p-0 print:bg-white text-gray-900 overflow-x-clip">
      {/* Toolbar */}
      <div className="max-w-4xl mx-auto mb-4 sm:mb-6 flex flex-col sm:flex-row sm:flex-wrap sm:items-center justify-between gap-3 print:hidden bg-white p-3 sm:p-4 rounded-xl border border-gray-200 shadow-xs">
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
                setActionError("");
                setActionSuccess("");
                const result = await approveSalesInvoice(invoice.id);
                if (!result.success) {
                  setActionError(result.error || "تعذر اعتماد الفاتورة.");
                  return;
                }
                await loadInvoice();
                setActionSuccess("تم اعتماد الفاتورة بنجاح.");
              }}
            >
              <CheckCircle2 className="w-4 h-4" />
              <span>اعتماد الآن</span>
            </Button>
          )}

          {invoice.status !== "CANCELLED" && netRemainingDue > 0 && (
            <Button size="sm" variant="dark" onClick={() => { setPayAmount(roundMoney(netRemainingDue)); setShowPayModal(true); }}>
              <Wallet className="w-4 h-4" />
              <span>إيصال دفعة</span>
            </Button>
          )}
          {invoice.status === "DRAFT" && (
            <Button
              size="sm"
              variant="destructive"
              onClick={() => {
                setCancelReason("");
                setActionError("");
                setShowCancelDialog(true);
              }}
            >
              <XCircle className="w-4 h-4" />
              <span>إلغاء المسودة</span>
            </Button>
          )}
          {invoice.status === "APPROVED" && (
            <Link href={`/returns?invoiceId=${invoice.id}`}>
              <Button size="sm" variant="outline">
                <RotateCcw className="w-4 h-4" />
                <span>تسجيل مرتجع</span>
              </Button>
            </Link>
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

      <div aria-live="assertive" aria-atomic="true" className="max-w-4xl mx-auto">
        {actionError && <p role="alert" className="mb-3 rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-bold text-rose-800">{actionError}</p>}
      </div>
      <div aria-live="polite" aria-atomic="true" className="max-w-4xl mx-auto">
        {actionSuccess && <p role="status" className="mb-3 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-bold text-emerald-800">{actionSuccess}</p>}
      </div>

      {invoice.status === "APPROVED" && (
        <p role="status" className="max-w-4xl mx-auto mb-3 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-xs font-bold text-amber-900 print:hidden">
          لا يمكن إلغاء الفاتورة المعتمدة مباشرة. استخدم المرتجعات لتسجيل رد البضاعة أو المبلغ مع السبب.
          <Link href={`/returns?invoiceId=${invoice.id}`} className="mr-1 underline">فتح شاشة المرتجعات</Link>
        </p>
      )}

      {/* Document Sheet */}
      {printMode === "THERMAL" ? (
        <div className="max-w-[320px] mx-auto bg-white p-4 border border-gray-300 shadow-lg text-[11px] font-sans space-y-2.5">
          <div className="text-center border-b border-dashed border-gray-400 pb-2">
            <h2 className="font-black text-sm">{organizationName}</h2>
            <p className="text-gray-600">{organizationAddress}</p>
            {organizationPhone && <p className="font-bold">هاتف: {organizationPhone}</p>}
          </div>
          <div className="space-y-1 border-b border-dashed border-gray-400 pb-2">
            <div><strong>فاتورة:</strong> {invoice.invoice_number}</div>
            <div><strong>التاريخ:</strong> <span className="whitespace-nowrap">{formatDate(invoice.invoice_date)}</span></div>
            <div><strong>العميل:</strong> {displayCustomerName}</div>
            <div><strong>الحالة:</strong> {invoiceStatusAr}</div>
          </div>
          <table className="w-full text-right">
            <thead>
              <tr className="border-b border-gray-400">
                <th className="py-1">الصنف</th>
                <th className="py-1 text-center">الكمية</th>
                <th className="py-1 text-center">الضريبة</th>
                <th className="py-1 text-left">الإجمالي</th>
              </tr>
            </thead>
            <tbody>
              {invoice.lines.map((l: any) => {
                const retQty = returnQtyByLine.get(l.id) || 0;
                const retAmt = returnAmtByLine.get(l.id) || 0;
                const netLineAmt = Math.max(0, Number(l.total_line_amount) - retAmt);
                return (
                <tr key={l.id} className="border-b border-gray-200">
                  <td className="py-1">
                    {l.product_name_snap}
                    {l.size_label_snap ? <span className="block text-[9px] text-gray-600">مقاس: {l.size_label_snap}</span> : null}
                    {l.bars_count ? <span className="block text-[9px] text-gray-500">({l.bars_count} سيخ)</span> : null}
                  </td>
                  <td className="py-1 text-center">
                    {l.entered_quantity} {formatUnitLabel(l.unit?.code || l.unit_name_snap || "UNIT", l.unit_name_snap || l.unit?.name_ar || "وحدة")}
                    {retQty > 0 && <span className="block text-[9px] font-bold text-amber-700">مرتجع {retQty} / صافي {remainingReturnableQuantity(Number(l.entered_quantity), retQty)}</span>}
                  </td>
                  <td className="py-1 text-center">{Number(l.vat_rate_snap ?? invoice.vat_rate ?? 14) === 0 ? "معفى" : `${Number(l.vat_rate_snap ?? invoice.vat_rate ?? 14)}%`}</td>
                  <td className="py-1 text-left font-bold">
                    {formatCurrency(netLineAmt)}
                    {retAmt > 0 && <span className="block text-[8px] text-gray-400 line-through">{formatCurrency(Number(l.total_line_amount))}</span>}
                  </td>
                </tr>
                );
              })}
            </tbody>
          </table>
          <div className="space-y-1 border-t border-dashed border-gray-400 pt-2 font-bold">
            <div className="flex justify-between"><span>إجمالي الفاتورة الأصلي:</span><span>{formatCurrency(Number(invoice.total_amount))}</span></div>
            {totalReturnedAmount > 0 && (
              <>
                <div className="flex justify-between text-rose-700"><span>إجمالي المرتجعات:</span><span>-{formatCurrency(totalReturnedAmount)}</span></div>
                <div className="flex justify-between text-brand border-t border-dashed border-gray-300 pt-1"><span>الصافي بعد المرتجع:</span><span>{formatCurrency(netTotalAfterReturns)}</span></div>
              </>
            )}
            <div className="flex justify-between"><span>ضريبة القيمة المضافة:</span><span>{formatCurrency(Number(invoice.tax_amount || 0))}</span></div>
            <div className="flex justify-between"><span>المدفوع:</span><span>{formatCurrency(Number(invoice.paid_amount))}</span></div>
            <div className="flex justify-between"><span>المتبقي المستحق:</span><span>{formatCurrency(netRemainingDue)}</span></div>
          </div>
          <div className="flex flex-col items-center pt-2 border-t border-dashed border-gray-400">
            <QrCodeSvg value={qrValue} size={96} />
            <span className="text-[9px] text-gray-500 mt-1">امسح الكود لمراجعة الفاتورة</span>
          </div>
        </div>
      ) : (
        <div className={`${printMode === "A5" ? "max-w-2xl" : "max-w-4xl"} mx-auto bg-white p-4 sm:p-6 md:p-8 rounded-2xl border border-gray-200 shadow-lg print:border-none print:shadow-none print:p-4`}>
          {/* Header */}
          <div className="flex flex-col sm:flex-row sm:items-start justify-between border-b-2 border-brand pb-4 sm:pb-5 mb-5 sm:mb-6 gap-4">
            <div className="min-w-0">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 sm:w-11 sm:h-11 shrink-0 rounded-xl bg-brand text-white flex items-center justify-center font-black text-lg sm:text-xl">ش</div>
                <div className="min-w-0">
                  <h1 className="text-base sm:text-xl font-black text-gray-900 break-words">{organizationName}</h1>
                  <p className="text-[11px] sm:text-xs text-gray-500 break-words">
                    {organizationAddress}{organizationAddress && organizationPhone ? " | " : ""}
                    {organizationPhone ? `هاتف: ${organizationPhone}` : ""}
                  </p>
                </div>
              </div>
              {organizationCommercialReg && (
                <p className="text-[11px] text-gray-500 mt-2 break-words">سجل تجاري: {organizationCommercialReg} | بطاقة ضريبية: {organizationTaxNumber}</p>
              )}
            </div>

            <div className="flex items-center justify-between sm:justify-end gap-4 shrink-0">
              <div className="text-right sm:text-left">
                <span className="text-xs font-extrabold text-brand block">فاتورة مبيعات</span>
                <strong className="text-base sm:text-lg font-black block">{invoice.invoice_number}</strong>
                <span className="text-xs text-gray-500 block">التاريخ: {formatDate(invoice.invoice_date)}</span>
              </div>
              <QrCodeSvg value={qrValue} size={74} />
            </div>
          </div>

          {invoice.status === "CANCELLED" && (
            <div className="mb-4 p-3 bg-rose-50 border border-rose-200 rounded-xl text-rose-800 text-xs font-bold">
              ⚠️ هذه الفاتورة ملغاة — السبب: {invoice.cancel_reason || "-"}
            </div>
          )}

          {/* Customer & Warehouse Info */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 sm:gap-4 bg-gray-50 p-3.5 sm:p-4 rounded-xl border border-gray-200 mb-5 sm:mb-6 text-xs">
            <div className="space-y-1">
              <div><strong className="text-gray-500">العميل:</strong> <span className="font-bold">{parentDisplayName}</span></div>
              {subAccountDisplayName && (
                <div><strong className="text-gray-500">الحساب الفرعي / المستلم:</strong> <span className="font-extrabold text-brand-dark">{subAccountDisplayName}</span></div>
              )}
              <div><strong className="text-gray-500">الهاتف:</strong> {invoice.customer_phone_snap || invoice.customer?.phone || "-"}</div>
              <div><strong className="text-gray-500">العنوان:</strong> {invoice.customer_address_snap || invoice.customer?.address || "-"}</div>
              {invoice.contractor_name_snap && (
                <div><strong className="text-gray-500">المقاول:</strong> <span className="font-bold">{invoice.contractor_name_snap}</span></div>
              )}
            </div>
            <div className="space-y-1">
              <div><strong className="text-gray-500">المخزن الصادر:</strong> {invoice.warehouse_name_snap || invoice.warehouse?.name_ar}</div>
              <div><strong className="text-gray-500">نوع الدفع:</strong> {paymentTypeAr}</div>
              <div><strong className="text-gray-500">الحالة:</strong> {invoiceStatusAr}</div>
              {(invoice.delivered_by_name_snap || invoice.loaded_by_name_snap || invoice.carried_by_name_snap) && (
                <div className="pt-1 text-[11px] text-gray-700">
                  {invoice.delivered_by_name_snap && <span className="inline-block ml-2"><strong>التوصيل:</strong> {invoice.delivered_by_name_snap}</span>}
                  {invoice.loaded_by_name_snap && <span className="inline-block ml-2"><strong>التحميل:</strong> {invoice.loaded_by_name_snap}</span>}
                  {invoice.carried_by_name_snap && <span className="inline-block"><strong>الشيّال:</strong> {invoice.carried_by_name_snap}</span>}
                </div>
              )}
            </div>
          </div>

          {/* Lines Table */}
          <div
            role="region"
            aria-label="بنود الفاتورة"
            tabIndex={0}
            className="mb-6 overflow-x-auto rounded-lg border border-gray-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
          >
          <table className="w-full min-w-[576px] text-right text-xs border-collapse">
            <thead>
              <tr className="bg-nav text-white">
                <th className="p-2.5 rounded-tr-lg">#</th>
                <th className="p-2.5">الصنف والمواصفات</th>
                <th className="p-2.5 text-center">الكمية / الوحدة</th>
                <th className="p-2.5 text-center">الأسياخ / الوزن</th>
                <th className="p-2.5 text-center">السعر</th>
                <th className="p-2.5 text-center">المرتجع</th>
                <th className="p-2.5 text-center">المتبقي للإرجاع</th>
                <th className="p-2.5 text-center">الضريبة</th>
                <th className="p-2.5 text-left rounded-tl-lg">الإجمالي</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-200 border border-gray-200">
              {invoice.lines.map((l: any, idx: number) => {
                const retQty = returnQtyByLine.get(l.id) || 0;
                const retAmt = returnAmtByLine.get(l.id) || 0;
                const netLineAmt = Math.max(0, Number(l.total_line_amount) - retAmt);
                return (
                <tr key={l.id}>
                  <td className="p-2.5 font-bold text-gray-500">{idx + 1}</td>
                  <td className="p-2.5 font-bold">
                    {l.product_name_snap}
                    {l.size_label_snap && <span className="block text-[10px] text-blue-700">المقاس: {l.size_label_snap}</span>}
                    {l.line_notes && <span className="block text-[10px] text-gray-500">ملاحظة: {l.line_notes}</span>}
                    {l.scrap_reason && <span className="block text-[10px] text-amber-700">ملاحظة التالف: {l.scrap_reason}</span>}
                  </td>
                  <td className="p-2.5 text-center font-bold">{l.entered_quantity} {formatUnitLabel(l.unit?.code || l.unit_name_snap || "UNIT", l.unit_name_snap || l.unit?.name_ar || "وحدة")}</td>
                  <td className="p-2.5 text-center text-[11px] text-gray-600">
                    {l.bars_count ? `${l.bars_count} سيخ` : ""}
                    {l.bars_count && l.weight_kg ? " / " : ""}
                    {l.weight_kg ? `${l.weight_kg} كجم (${(Number(l.weight_kg) / 1000).toFixed(3)} طن)` : ""}
                    {!l.bars_count && !l.weight_kg && "-"}
                  </td>
                  <td className="p-2.5 text-center">{formatCurrency(Number(l.unit_price_snap))}</td>
                  <td className="p-2.5 text-center font-bold text-amber-700">
                    {retQty > 0 ? (
                      <>
                        <span>{retQty}</span>
                        <span className="block text-[10px] text-rose-700">-{formatCurrency(retAmt)}</span>
                      </>
                    ) : "0"}
                  </td>
                  <td className="p-2.5 text-center font-bold text-emerald-700">{remainingReturnableQuantity(Number(l.entered_quantity), retQty)}</td>
                  <td className="p-2.5 text-center">
                    {Number(l.vat_rate_snap ?? invoice.vat_rate ?? 14) === 0
                      ? "معفى"
                      : !hasLineTaxSnapshots && Number(invoice.tax_amount || 0) > 0
                      ? `${Number(l.vat_rate_snap ?? invoice.vat_rate ?? 14)}% ضمن إجمالي الضريبة`
                      : `${Number(l.vat_rate_snap ?? invoice.vat_rate ?? 14)}% · ${formatCurrency(Number(l.vat_amount || 0))}`}
                  </td>
                  <td className="p-2.5 text-left font-black">
                    {formatCurrency(netLineAmt)}
                    {retAmt > 0 && <span className="block text-[10px] text-gray-400 line-through font-normal">{formatCurrency(Number(l.total_line_amount))}</span>}
                  </td>
                </tr>
                );
              })}
            </tbody>
          </table>
          </div>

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
                      <span>{r.receipt_number} ({translatePaymentMethod(r.payment_method)}) {r.verification_status === "PENDING_REVIEW" ? "⏳ قيد المراجعة" : ""}</span>
                      <strong className="text-emerald-800">{formatCurrency(Number(r.amount))}</strong>
                    </div>
                  ))}
                </div>
              )}
              <div className="p-3 bg-blue-50/60 rounded-xl border border-blue-200">
                <strong className="block mb-1 text-blue-900">المرتجعات المسجلة على الفاتورة:</strong>
                {salesReturns.length === 0 ? (
                  <p className="text-[11px] text-gray-600">لا توجد مرتجعات مسجلة.</p>
                ) : salesReturns.map((salesReturn: any) => (
                  <div key={salesReturn.id} className="border-t border-blue-100 py-2 first:border-t-0 first:pt-0">
                    <div className="flex justify-between text-[11px] font-bold">
                      <span>{salesReturn.return_number} · {formatDate(salesReturn.return_date)}{salesReturn.status === "VOIDED" ? " · ملغي" : ""}</span>
                      <span>{formatCurrency(Number(salesReturn.total_refund_amount))}</span>
                    </div>
                    {salesReturn.status === "VOIDED" && <p className="mt-1 text-[10px] font-semibold text-rose-700">سبب الإلغاء: {salesReturn.void_reason || "-"}</p>}
                    {(salesReturn.lines || []).filter((line: any) => Number(line.returned_quantity) > 0 && !line.reversal_of_line_id).map((line: any) => {
                      const sourceLine = invoice.lines.find((item: any) => item.id === line.original_line_id);
                      return (
                        <div key={line.original_line_id} className="mt-1 flex justify-between text-[10px] text-gray-600">
                          <span>{sourceLine?.product_name_snap || "صنف الفاتورة"}</span>
                          <span>مرتجع {line.returned_quantity} {sourceLine?.unit?.name_ar || ""} · متبقي {remainingReturnableQuantity(Number(sourceLine?.entered_quantity || 0), returnQtyByLine.get(line.original_line_id) || 0)} {sourceLine?.unit?.name_ar || ""}</span>
                        </div>
                      );
                    })}
                  </div>
                ))}
              </div>
            </div>

            <div className="bg-gray-50 p-4 rounded-xl border border-gray-200 space-y-2 text-xs">
              <div className="flex justify-between"><span>المجموع الفرعي:</span><strong>{formatCurrency(Number(invoice.subtotal))}</strong></div>
              <div className="flex justify-between"><span>الخصم:</span><strong>{formatCurrency(Number(invoice.discount_amount))}</strong></div>
              <div className="flex justify-between"><span>النولون والمشال:</span><strong>{formatCurrency(Number(invoice.freight_charge))}</strong></div>
              <div className="flex justify-between"><span>ضريبة القيمة المضافة:</span><strong>{formatCurrency(Number(invoice.tax_amount || 0))}</strong></div>
              <div className="flex justify-between font-bold border-t border-gray-300 pt-2">
                <span>إجمالي الفاتورة الأصلي:</span>
                <span>{formatCurrency(Number(invoice.total_amount))}</span>
              </div>
              {totalReturnedAmount > 0 && (
                <>
                  <div className="flex justify-between text-rose-700 font-bold">
                    <span>إجمالي المرتجعات ({returnSettlementLabel}):</span>
                    <span>-{formatCurrency(totalReturnedAmount)}</span>
                  </div>
                  {totalCreditAddedByReturns > 0 && (
                    <div className="flex justify-between text-emerald-700 font-bold text-[11px]">
                      <span>تحويل لرصيد دائن للعميل:</span>
                      <span>{formatCurrency(totalCreditAddedByReturns)}</span>
                    </div>
                  )}
                  <div className="flex justify-between text-base font-black text-brand border-t border-gray-300 pt-2">
                    <span>الصافي النهائي بعد المرتجع:</span>
                    <span>{formatCurrency(netTotalAfterReturns)}</span>
                  </div>
                </>
              )}
              {totalReturnedAmount === 0 && (
                <div className="flex justify-between text-base font-black text-brand">
                  <span>الإجمالي النهائي:</span>
                  <span>{formatCurrency(Number(invoice.total_amount))}</span>
                </div>
              )}
              <div className="flex justify-between text-emerald-700 font-bold">
                <span>إجمالي المدفوع:</span>
                <span>{formatCurrency(Number(invoice.paid_amount))}</span>
              </div>
              <div className={`flex justify-between font-bold ${netRemainingDue > 0 ? "text-rose-700" : "text-gray-700"}`}>
                <span>الرصيد المتبقي المستحق:</span>
                <span>{formatCurrency(netRemainingDue)}</span>
              </div>
            </div>
          </div>
        </div>
      )}

      {showCancelDialog && (
        <PanelDialog
          ariaLabel="إلغاء مسودة الفاتورة"
          onClose={() => {
            if (!cancelLoading) setShowCancelDialog(false);
          }}
          panelClassName="contents"
        >
          <form
            onSubmit={async (event) => {
              event.preventDefault();
              if (cancelReason.trim().length < 3) {
                setActionError("يجب كتابة سبب الإلغاء بالتفصيل قبل تنفيذ العملية.");
                return;
              }
              setCancelLoading(true);
              setActionError("");
              setActionSuccess("");
              try {
                const result = await cancelSalesInvoiceAction({ invoiceId: invoice.id, reason: cancelReason.trim(), refundCash: false });
                if (!result.success) throw new Error(result.message);
                await loadInvoice();
                setShowCancelDialog(false);
                setActionSuccess("تم إلغاء المسودة بنجاح.");
              } catch (error) {
                setActionError(error instanceof Error ? error.message : "تعذر إلغاء المسودة.");
              } finally {
                setCancelLoading(false);
              }
            }}
            className="w-full max-w-md max-h-[calc(100dvh-2rem)] overflow-y-auto rounded-2xl bg-white p-6 shadow-2xl"
          >
            <h2 className="text-base font-extrabold">إلغاء مسودة الفاتورة</h2>
            <p className="mt-2 text-xs text-gray-600">سيتم إلغاء المسودة مع حفظ سبب الإلغاء في سجل التدقيق.</p>
            <label htmlFor="cancel-invoice-reason" className="mt-4 block text-xs font-bold">سبب الإلغاء *</label>
            <textarea
              id="cancel-invoice-reason"
              required
              minLength={3}
              rows={4}
              value={cancelReason}
              onChange={(event) => setCancelReason(event.target.value)}
              className="mt-1 w-full rounded-lg border border-gray-300 p-3 text-sm"
            />
            {actionError && <p role="alert" className="mt-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-bold text-rose-800">{actionError}</p>}
            <div className="mt-5 flex justify-end gap-2 border-t pt-4">
              <Button type="button" variant="outline" disabled={cancelLoading} onClick={() => setShowCancelDialog(false)}>رجوع</Button>
              <Button type="submit" variant="destructive" disabled={cancelLoading || cancelReason.trim().length < 3}>{cancelLoading ? "جارٍ الإلغاء..." : "تأكيد الإلغاء"}</Button>
            </div>
          </form>
        </PanelDialog>
      )}

      {/* Partial/Full Payment Receipt Modal */}
      {showPayModal && (
        <PanelDialog
          ariaLabel="إصدار إيصال استلام دفعة"
          onClose={() => setShowPayModal(false)}
          className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4 print:hidden"
          panelClassName="contents"
        >
          <form onSubmit={handleIssuePartialReceipt} className="bg-white rounded-2xl p-6 max-w-md w-full max-h-[calc(100dvh-2rem)] overflow-y-auto space-y-4 shadow-2xl">
            <h3 className="text-base font-extrabold">إصدار إيصال استلام دفعة (جزئي / كلي)</h3>
            {actionError && <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-bold text-rose-800">{actionError}</p>}
            <div className="p-3 bg-gray-50 rounded-xl text-xs space-y-1">
              <div>إجمالي الفاتورة: <strong>{formatCurrency(netTotalAfterReturns)}</strong></div>
              <div>المدفوع سابقاً: <strong>{formatCurrency(Number(invoice.paid_amount))}</strong></div>
              <div>المتبقي الحالي: <strong className="text-rose-600">{formatCurrency(netRemainingDue)}</strong></div>
            </div>
            <div>
              <label className="block text-xs font-bold mb-1">المبلغ المدفوع الآن</label>
              <NumericInput
                step="0.01"
                max={roundMoney(netRemainingDue)}
                required
                value={roundMoney(payAmount)}
                onChange={(e) => setPayAmount(roundMoney(e.target.value))}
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
        </PanelDialog>
      )}
    </div>
  );
}
