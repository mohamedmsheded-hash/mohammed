"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import {
  Printer,
  ArrowRight,
  Lock,
  BookmarkCheck,
  Wallet,
  CheckCircle2,
  XCircle,
  MessageCircle,
  ShieldAlert,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { QrCodeSvg } from "@/components/ui/qr-code";
import { formatCurrency, formatDate } from "@/lib/utils";
import { buildWhatsAppUrl, formatInvoiceWhatsAppMessage } from "@/lib/whatsapp";
import { createClient } from "@/lib/supabase/client";
import { createReceiptVoucherAction } from "@/server/actions/finance";
import { createSalesInvoiceDraft, approveSalesInvoice, cancelReservationAction } from "@/server/actions/sales";

export default function ReservationQrViewPage() {
  const params = useParams();
  const router = useRouter();
  const identifier = params?.id as string;

  const [loading, setLoading] = useState(true);
  const [authorized, setAuthorized] = useState(false);
  const [isLoggedIn, setIsLoggedIn] = useState(false);
  const [reservation, setReservation] = useState<any>(null);
  const [receipts, setReceipts] = useState<any[]>([]);
  const [paymentMethods, setPaymentMethods] = useState<any[]>([]);
  const [cashboxes, setCashboxes] = useState<any[]>([]);
  const [printMode, setPrintMode] = useState<"A4" | "THERMAL">("A4");

  const [showPayModal, setShowPayModal] = useState(false);
  const [payAmount, setPayAmount] = useState(0);
  const [payMethodId, setPayMethodId] = useState("");
  const [proofFile, setProofFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);

  const loadReservation = async () => {
    setLoading(true);
    const supabase = createClient();

    const { data: { user } } = await supabase.auth.getUser();
    setIsLoggedIn(Boolean(user));

    if (!user) {
      setAuthorized(false);
      setLoading(false);
      return;
    }

    const { data: profile } = await supabase
      .from("profiles")
      .select("id, organization_id, branch_id, role_code, permissions_json")
      .eq("id", user.id)
      .single();

    const perms = (profile?.permissions_json || {}) as Record<string, boolean>;
    const canViewQr = profile?.role_code === "ADMIN" || Boolean(perms.qr_scan_reservation);
    setAuthorized(canViewQr);

    if (!canViewQr) {
      setLoading(false);
      return;
    }

    // Lookup by id OR qr_token
    const { data: res } = await supabase
      .from("reservations")
      .select(
        "*, customer:customers!reservations_customer_id_fkey(id,name_ar,phone,address), sub_customer:customers!reservations_sub_customer_id_fkey(id,name_ar), warehouse:warehouses(name_ar), lines:reservation_lines(*, unit:units(name_ar))"
      )
      .or(`id.eq.${identifier},qr_token.eq.${identifier}`)
      .single();

    if (res) {
      setReservation(res);
      setPayAmount(Math.max(0, Number(res.remaining_amount || 0)));

      // Log QR scan access into audit_logs
      await supabase.from("audit_logs").insert({
        organization_id: res.organization_id,
        user_id: user.id,
        action: "QR_SCAN_RESERVATION",
        entity_name: "reservations",
        entity_id: res.id,
        new_values: { reservation_number: res.reservation_number },
      });

      const [{ data: recs }, { data: methods }, { data: boxes }] = await Promise.all([
        supabase.from("receipts").select("*").eq("reservation_id", res.id).order("created_at", { ascending: false }),
        supabase.from("payment_methods").select("*").eq("is_active", true).order("sort_order"),
        supabase.from("cashboxes").select("id,name_ar,type").eq("is_active", true),
      ]);
      setReceipts(recs || []);
      setPaymentMethods(methods || []);
      setCashboxes(boxes || []);
      if (methods?.[0]) setPayMethodId(methods[0].id);
    }

    setLoading(false);
  };

  useEffect(() => {
    if (identifier) void loadReservation();
  }, [identifier]);

  const handleConvertRemainingToInvoice = async () => {
    if (!reservation) return;
    const unfulfilled = (reservation.lines || []).filter(
      (l: any) => Number(l.base_quantity) > Number(l.fulfilled_base_qty || 0)
    );
    if (unfulfilled.length === 0) {
      alert("تم تحويل وصرف كامل كميات هذا الحجز مسبقاً.");
      return;
    }
    if (!confirm("هل تريد تحويل الكميات المحجوزة المتبقية الآن إلى فاتورة بيع رسمية وخصمها فعلياً من المخزن؟")) {
      return;
    }

    setBusy(true);
    try {
      const invRes = await createSalesInvoiceDraft({
        organization_id: reservation.organization_id,
        branch_id: reservation.branch_id,
        warehouse_id: reservation.warehouse_id,
        customer_id: reservation.customer_id,
        sub_customer_id: reservation.sub_customer_id,
        source_reservation_id: reservation.id,
        invoice_date: new Date().toISOString().slice(0, 10),
        payment_type: Number(reservation.remaining_amount) > 0 ? "SPLIT" : "CASH",
        discount_amount: Number(reservation.discount_amount || 0),
        freight_charge: Number(reservation.freight_charge || 0),
        paid_amount: Number(reservation.paid_amount || 0),
        notes: `صرف محجوز سابقاً رقم ${reservation.reservation_number}`,
        lines: unfulfilled.map((rl: any) => {
          const remBase = Number(rl.base_quantity) - Number(rl.fulfilled_base_qty || 0);
          const factor = Number(rl.conversion_factor || 1);
          return {
            product_id: rl.product_id,
            entered_quantity: Number((remBase / factor).toFixed(3)),
            entered_unit_id: rl.entered_unit_id,
            conversion_factor: factor,
            base_quantity: remBase,
            unit_price: Number(rl.unit_price_snap),
            line_discount: Number(rl.line_discount || 0),
            bars_count: rl.bars_count || null,
            weight_kg: rl.weight_kg ? Number(rl.weight_kg) : null,
            is_scrap: Boolean(rl.is_scrap),
            scrap_reason: rl.scrap_reason || null,
            custom_price_override: Boolean(rl.is_scrap),
            source_reservation_line_id: rl.id,
          };
        }),
      });
      await approveSalesInvoice(invRes.invoiceId);
      alert(`تم إصدار واعتماد فاتورة البيع ${invRes.invoiceNumber} وخصم المحجوز من المخزن بنجاح!`);
      router.push(`/sales/${invRes.invoiceId}`);
    } catch (err: any) {
      alert(err.message);
    } finally {
      setBusy(false);
    }
  };

  const handlePayInstallment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reservation || payAmount <= 0) return;
    setBusy(true);
    try {
      const supabase = createClient();
      let proofUrl: string | null = null;
      if (proofFile) {
        const ext = proofFile.name.split(".").pop() || "jpg";
        const path = `proofs/${Date.now()}.${ext}`;
        await supabase.storage.from("erp-documents").upload(path, proofFile);
        proofUrl = path;
      }
      const method = paymentMethods.find((m) => m.id === payMethodId);
      await createReceiptVoucherAction({
        organization_id: reservation.organization_id,
        cashbox_id: method?.cashbox_id || cashboxes[0]?.id,
        customer_id: reservation.customer_id,
        reservation_id: reservation.id,
        payment_method_id: method?.id || null,
        receipt_date: new Date().toISOString().slice(0, 10),
        amount: payAmount,
        payment_method: method?.code || "CASH",
        proof_image_url: proofUrl,
        requires_verification: Boolean(method?.requires_verification),
        total_required_snapshot: Number(reservation.total_amount),
        previously_paid_snapshot: Number(reservation.paid_amount),
        notes: `دفعة سداد على الحجز ${reservation.reservation_number}`,
      });
      setShowPayModal(false);
      await loadReservation();
    } catch (err: any) {
      alert(err.message);
    } finally {
      setBusy(false);
    }
  };

  if (loading) {
    return <div className="min-h-screen flex items-center justify-center font-bold text-sm">جاري فحص الصلاحيات وتحميل بيانات الحجز...</div>;
  }

  // Permission Gate (Req #3: يفتح كل حاجة بس لو معايا الصلاحيات بكده)
  if (!isLoggedIn || !authorized) {
    return (
      <div className="min-h-screen bg-gray-100 flex items-center justify-center p-4" dir="rtl">
        <div className="max-w-md w-full bg-white rounded-2xl border border-gray-200 p-8 text-center space-y-4 shadow-lg">
          <div className="w-16 h-16 bg-amber-50 text-amber-600 rounded-full flex items-center justify-center mx-auto">
            {isLoggedIn ? <ShieldAlert className="w-8 h-8" /> : <Lock className="w-8 h-8" />}
          </div>
          <h1 className="text-lg font-black text-gray-900">
            {isLoggedIn ? "صلاحيات غير كافية لفتح إيصال QR" : "مطلوب تسجيل دخول الموظف"}
          </h1>
          <p className="text-xs text-gray-500 leading-relaxed">
            {isLoggedIn
              ? "حسابك الحالي لا يملك صلاحية (فتح QR الحجوزات وتنفيذ الإجراءات). يرجى مراجعة المدير العام لتفعيل الصلاحية."
              : "بيانات هذا الحجز محمية. يجب تسجيل الدخول بحساب موظف مصرح له لعرض التفاصيل والدفعات."}
          </p>
          <div className="pt-2 flex justify-center gap-3">
            {!isLoggedIn && (
              <Link href="/login">
                <Button variant="default">تسجيل الدخول الآن</Button>
              </Link>
            )}
            <Link href="/sales">
              <Button variant="outline">العودة للمبيعات</Button>
            </Link>
          </div>
        </div>
      </div>
    );
  }

  if (!reservation) {
    return <div className="min-h-screen flex items-center justify-center font-bold text-rose-600">لم يتم العثور على إيصال الحجز</div>;
  }

  const qrUrl =
    typeof window !== "undefined"
      ? `${window.location.origin}/reservations/${reservation.qr_token}`
      : `/reservations/${reservation.qr_token}`;

  return (
    <div className="min-h-screen bg-gray-100 p-4 md:p-8 print:p-0 print:bg-white text-gray-900">
      {/* Toolbar */}
      <div className="max-w-4xl mx-auto mb-6 flex flex-wrap items-center justify-between gap-3 print:hidden bg-white p-4 rounded-xl border border-gray-200 shadow-xs">
        <Link href="/sales" className="flex items-center gap-1.5 text-xs font-bold text-gray-600 hover:text-gray-900">
          <ArrowRight className="w-4 h-4" />
          <span>المبيعات والحجوزات</span>
        </Link>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex bg-gray-100 p-1 rounded-lg text-xs font-semibold">
            <button onClick={() => setPrintMode("A4")} className={`px-3 py-1 rounded-md ${printMode === "A4" ? "bg-white shadow-xs" : ""}`}>A4</button>
            <button onClick={() => setPrintMode("THERMAL")} className={`px-3 py-1 rounded-md ${printMode === "THERMAL" ? "bg-white shadow-xs" : ""}`}>80mm</button>
          </div>

          {reservation.status !== "CANCELLED" && reservation.status !== "COMPLETED" && (
            <>
              <Button size="sm" variant="default" disabled={busy} onClick={handleConvertRemainingToInvoice}>
                <CheckCircle2 className="w-4 h-4" />
                <span>تحويل لفاتورة بيع (صرف من المخزن)</span>
              </Button>
              <Button size="sm" variant="dark" onClick={() => setShowPayModal(true)}>
                <Wallet className="w-4 h-4" />
                <span>سداد دفعة</span>
              </Button>
              <Button
                size="sm"
                variant="destructive"
                disabled={busy}
                onClick={async () => {
                  const r = prompt("سبب إلغاء الحجز:");
                  if (r) {
                    await cancelReservationAction({ reservationId: reservation.id, reason: r, refundMode: "NONE" });
                    await loadReservation();
                  }
                }}
              >
                <XCircle className="w-4 h-4" />
                <span>إلغاء الحجز</span>
              </Button>
            </>
          )}

          <Button
            size="sm"
            variant="secondary"
            onClick={() => {
              const msg = formatInvoiceWhatsAppMessage({
                docTypeLabel: "إيصال حجز بضاعة",
                docNumber: reservation.reservation_number,
                customerName: reservation.customer?.name_ar || "عميل",
                date: reservation.reservation_date,
                totalAmount: Number(reservation.total_amount),
                paidAmount: Number(reservation.paid_amount),
                remainingAmount: Number(reservation.remaining_amount),
                qrLink: qrUrl,
              });
              window.open(buildWhatsAppUrl(reservation.customer?.phone, msg), "_blank");
            }}
          >
            <MessageCircle className="w-4 h-4 text-emerald-600" />
            <span>واتساب</span>
          </Button>

          <Button size="sm" variant="outline" onClick={() => window.print()}>
            <Printer className="w-4 h-4" />
            <span>طباعة</span>
          </Button>
        </div>
      </div>

      {/* Sheet */}
      <div className={`${printMode === "THERMAL" ? "max-w-[320px] p-4 text-[11px]" : "max-w-4xl p-8"} mx-auto bg-white rounded-2xl border border-gray-200 shadow-lg print:border-none print:shadow-none`}>
        <div className="flex items-start justify-between border-b-2 border-nav pb-5 mb-5 gap-4">
          <div>
            <div className="flex items-center gap-2 text-brand font-extrabold text-xs mb-1">
              <BookmarkCheck className="w-4 h-4" />
              <span>إيصال حجز كميات (لا يخصم من المخزون إلا عند الصرف بفاتورة)</span>
            </div>
            <h1 className="text-xl font-black">شركه شديد لتجارة مواد البناء</h1>
            <p className="text-xs text-gray-500 mt-1">
              العميل: <strong>{reservation.customer?.name_ar}</strong>
              {reservation.sub_customer?.name_ar ? ` (المستلم: ${reservation.sub_customer.name_ar})` : ""}
            </p>
            <p className="text-xs text-gray-500">رقم الحجز: <strong>{reservation.reservation_number}</strong> | التاريخ: {formatDate(reservation.reservation_date)}</p>
          </div>
          <div className="flex flex-col items-center shrink-0">
            <QrCodeSvg value={qrUrl} size={printMode === "THERMAL" ? 80 : 105} />
            <span className="text-[9px] text-gray-400 mt-1">QR الحجز الآمن</span>
          </div>
        </div>

        <table className="w-full text-right text-xs border-collapse mb-6">
          <thead>
            <tr className="bg-nav text-white">
              <th className="p-2.5">الصنف</th>
              <th className="p-2.5 text-center">المحجوز</th>
              <th className="p-2.5 text-center">المصروف سابقاً</th>
              <th className="p-2.5 text-center">المتبقي للصرف</th>
              <th className="p-2.5 text-left">الإجمالي</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-200 border">
            {(reservation.lines || []).map((l: any) => {
              const remBase = Math.max(0, Number(l.base_quantity) - Number(l.fulfilled_base_qty || 0));
              return (
                <tr key={l.id}>
                  <td className="p-2.5 font-bold">
                    {l.product_name_snap}
                    {l.bars_count ? <span className="block text-[10px] text-gray-500">{l.bars_count} سيخ / {l.weight_kg} كجم</span> : null}
                  </td>
                  <td className="p-2.5 text-center">{l.entered_quantity} {l.unit?.name_ar}</td>
                  <td className="p-2.5 text-center text-emerald-700 font-bold">{l.fulfilled_base_qty || 0}</td>
                  <td className="p-2.5 text-center text-brand font-bold">{remBase}</td>
                  <td className="p-2.5 text-left font-black">{formatCurrency(Number(l.total_line_amount))}</td>
                </tr>
              );
            })}
          </tbody>
        </table>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
          <div className="p-3 bg-gray-50 rounded-xl border space-y-1">
            <strong className="block">إيصالات الدفعات المسجلة ({receipts.length}):</strong>
            {receipts.map((r) => (
              <div key={r.id} className="flex justify-between">
                <span>{r.receipt_number} ({r.payment_method})</span>
                <strong>{formatCurrency(Number(r.amount))}</strong>
              </div>
            ))}
          </div>
          <div className="p-4 bg-gray-50 rounded-xl border space-y-1.5">
            <div className="flex justify-between"><span>إجمالي قيمة الحجز:</span><strong>{formatCurrency(Number(reservation.total_amount))}</strong></div>
            <div className="flex justify-between text-emerald-700 font-bold"><span>المدفوع (عربون/دفعات):</span><span>{formatCurrency(Number(reservation.paid_amount))}</span></div>
            <div className="flex justify-between text-rose-600 font-black border-t pt-1"><span>المتبقي:</span><span>{formatCurrency(Number(reservation.remaining_amount))}</span></div>
          </div>
        </div>
      </div>

      {showPayModal && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4 print:hidden">
          <form onSubmit={handlePayInstallment} className="bg-white rounded-2xl p-6 max-w-md w-full space-y-4">
            <h3 className="font-extrabold text-base">تسجيل دفعة جزئية أو كلية للحجز</h3>
            <div>
              <label className="block text-xs font-bold mb-1">المبلغ</label>
              <input type="number" step="0.01" required value={payAmount} onChange={(e) => setPayAmount(Number(e.target.value))} className="w-full h-10 px-3 border rounded-lg font-extrabold" />
            </div>
            <div>
              <label className="block text-xs font-bold mb-1">طريقة الدفع</label>
              <select value={payMethodId} onChange={(e) => setPayMethodId(e.target.value)} className="w-full h-10 px-3 border rounded-lg text-xs font-bold">
                {paymentMethods.map((m) => <option key={m.id} value={m.id}>{m.name_ar}</option>)}
              </select>
            </div>
            <div>
              <label className="block text-xs font-bold mb-1">صورة الإيصال (إن وجدت)</label>
              <input type="file" accept="image/*" onChange={(e) => setProofFile(e.target.files?.[0] || null)} className="text-xs w-full" />
            </div>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => setShowPayModal(false)}>إلغاء</Button>
              <Button type="submit" disabled={busy}>{busy ? "جاري الحفظ..." : "حفظ الإيصال"}</Button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
