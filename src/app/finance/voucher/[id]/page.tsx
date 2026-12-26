"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import {
  Printer,
  ArrowRight,
  Wallet,
  Building2,
  CheckCircle2,
  FileText,
  DollarSign,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { formatCurrency, formatDate } from "@/lib/utils";
import { resolveCompanyIdentity, type ResolvedCompanyIdentity } from "@/lib/company-identity";
import { createClient } from "@/lib/supabase/client";

export default function VoucherPrintPage() {
  const params = useParams();
  const voucherId = params?.id as string;
  const [voucherData, setVoucherData] = useState<any>(null);
  const [companyIdentity, setCompanyIdentity] = useState<ResolvedCompanyIdentity | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    const loadVoucher = async () => {
      if (!voucherId) {
        setLoading(false);
        return;
      }
      const supabase = createClient();
      const [receiptResult, paymentResult] = await Promise.all([
        supabase.from("receipts").select("*").eq("receipt_number", voucherId).maybeSingle(),
        supabase.from("payments").select("*").eq("payment_number", voucherId).maybeSingle(),
      ]);
      const receipt = receiptResult.data;
      const payment = paymentResult.data;
      const source = receipt || payment;
      if (!source) {
        if (active) setLoading(false);
        return;
      }
      const isReceipt = Boolean(receipt);
      const [partyResult, cashboxResult, actorResult, organizationResult] = await Promise.all([
        isReceipt
          ? supabase.from("customers").select("name_ar").eq("id", receipt.customer_id).maybeSingle()
          : supabase.from("suppliers").select("name_ar").eq("id", payment.supplier_id).maybeSingle(),
        supabase.from("cashboxes").select("name_ar").eq("id", source.cashbox_id).maybeSingle(),
        supabase.from("profiles").select("full_name").eq("id", isReceipt ? receipt.received_by : payment.paid_by).maybeSingle(),
        supabase.from("organizations").select("name_ar, tax_number, commercial_reg, settings").eq("id", source.organization_id).maybeSingle(),
      ]);
      if (!active) return;
      setVoucherData({
        voucher_number: isReceipt ? receipt.receipt_number : payment.payment_number,
        voucher_date: isReceipt ? receipt.receipt_date : payment.payment_date,
        type: isReceipt ? "RECEIPT" : "PAYMENT",
        amount: Number(source.amount),
        party_name: partyResult.data?.name_ar || "-",
        payment_method: source.payment_method || "-",
        cashbox_name: cashboxResult.data?.name_ar || "-",
        notes: source.notes || "-",
        received_by_name: actorResult.data?.full_name || "-",
      });
      setCompanyIdentity(resolveCompanyIdentity(organizationResult.data));
      setLoading(false);
    };
    void loadVoucher();
    return () => { active = false; };
  }, [voucherId]);

  if (loading) return <div className="min-h-screen grid place-items-center text-sm font-bold">جاري تحميل السند...</div>;
  if (!voucherData) return <div className="min-h-screen grid place-items-center p-6 text-center"><div><h1 className="text-lg font-extrabold">السند غير موجود</h1><p className="mt-2 text-sm text-gray-600">لا يوجد سند قبض أو صرف فعلي بهذا الرقم في قاعدة البيانات.</p><Link href="/finance" className="mt-4 inline-flex items-center gap-2 text-sm font-bold text-primary"><ArrowRight className="h-4 w-4" />العودة للخزينة</Link></div></div>;

  const isReceipt = voucherData.type === "RECEIPT";

  return (
    <div className="min-h-screen bg-gray-100 p-2.5 sm:p-4 md:p-8 print:p-0 print:bg-white text-gray-900 font-sans overflow-x-clip">
      {/* Top Action Bar */}
      <div className="max-w-3xl mx-auto mb-4 sm:mb-6 flex flex-wrap items-center justify-between gap-2 print:hidden bg-white p-3 sm:p-4 rounded-xl border border-gray-200 shadow-xs">
        <Link
          href="/finance"
          className="flex items-center gap-1.5 text-xs font-bold text-gray-600 hover:text-gray-900"
        >
          <ArrowRight className="w-4 h-4" />
          <span>العودة لإدارة الخزينة</span>
        </Link>

        <Button
          onClick={() => window.print()}
          className="bg-primary hover:bg-primary-hover text-white flex items-center gap-2 text-xs shadow-sm"
        >
          <Printer className="w-4 h-4" />
          <span>طباعة السند</span>
        </Button>
      </div>

      {/* Voucher Body (A5/Half-page official format) */}
      <div className="max-w-3xl mx-auto bg-white p-4 sm:p-6 md:p-8 rounded-2xl border border-gray-200 shadow-lg print:border-none print:shadow-none print:p-4">
        {/* Header */}
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 border-b-2 border-primary pb-4 mb-5 sm:mb-6">
          <div className="flex items-center gap-3 min-w-0">
            {companyIdentity?.name && (
              <div className="w-10 h-10 shrink-0 rounded-lg bg-orange-600 text-white flex items-center justify-center font-black text-xl">
                {companyIdentity.name.trim().charAt(0)}
              </div>
            )}
            <div className="min-w-0">
              {companyIdentity?.name && (
                <h1 className="text-base sm:text-lg font-black text-gray-900 break-words">
                  {companyIdentity.name}
                </h1>
              )}
              {companyIdentity?.metaLine && (
                <p className="text-[11px] text-gray-500 font-semibold break-words">
                  {companyIdentity.metaLine}
                </p>
              )}
            </div>
          </div>

          <div className="text-right sm:text-left font-mono shrink-0">
            <div className={`inline-block px-3 py-1 rounded-md text-sm font-extrabold mb-1 ${
              isReceipt ? "bg-emerald-50 text-emerald-900 border border-emerald-200" : "bg-rose-50 text-rose-900 border border-rose-200"
            }`}>
              {isReceipt ? "سند قبض نقدية وشيكات" : "سند صرف نقدية"}
            </div>
            <div className="text-xs font-bold text-gray-800">{voucherData.voucher_number}</div>
            <div className="text-[11px] text-gray-500">{voucherData.voucher_date}</div>
          </div>
        </div>

        {/* Voucher Fields */}
        <div className="space-y-4 text-xs leading-relaxed">
          <div className="flex items-center justify-between bg-gray-50 p-3 rounded-lg border border-gray-200">
            <span className="font-bold text-gray-600">المبلغ بالأرقام:</span>
            <span className="font-mono font-extrabold text-primary text-xl">
              {formatCurrency(voucherData.amount)}
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 border-b border-gray-100 pb-3">
            <div>
              <span className="text-gray-500 block mb-0.5">
                {isReceipt ? "استلمنا من السيد / السادة:" : "صرفنا إلى السيد / السادة:"}
              </span>
              <span className="font-extrabold text-sm text-gray-900 block">
                {voucherData.party_name}
              </span>
            </div>

            <div>
              <span className="text-gray-500 block mb-0.5">مبلغ وقدره (كتابة وتفقيطاً):</span>
              <span className="font-bold text-gray-800 block">غير متاح</span>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 border-b border-gray-100 pb-3">
            <div>
              <span className="text-gray-500 block mb-0.5">طريقة الدفع والخزينة:</span>
              <span className="font-bold text-gray-800 block">
                نقداً - {voucherData.cashbox_name}
              </span>
            </div>

            <div>
              <span className="text-gray-500 block mb-0.5">وذلك مقابل / البيان:</span>
              <span className="font-medium text-gray-800 block">
                {voucherData.notes}
              </span>
            </div>
          </div>
        </div>

        {/* Signatures */}
        <div className="grid grid-cols-3 gap-6 text-center text-xs pt-8 mt-6 border-t-2 border-gray-200">
          <div>
            <div className="text-gray-500 mb-8 font-semibold">
              {isReceipt ? "المسدد / الدافع" : "المستلم"}
            </div>
            <div className="border-t border-dashed border-gray-400 pt-1 font-bold text-gray-800">
              التوقيع: .....................
            </div>
          </div>
          <div>
            <div className="text-gray-500 mb-8 font-semibold">أمين الخزينة / الكاشير</div>
            <div className="border-t border-dashed border-gray-400 pt-1 font-bold text-gray-800">
              {voucherData.received_by_name}
            </div>
          </div>
          <div>
            <div className="text-gray-500 mb-8 font-semibold">المدير المالي والحسابات</div>
            <div className="border-t border-dashed border-gray-400 pt-1 font-bold text-gray-800">
              -
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
