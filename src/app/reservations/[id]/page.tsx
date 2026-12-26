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
import { NumericInput } from "@/components/ui/numeric-input";
import { QrCodeSvg } from "@/components/ui/qr-code";
import { formatCurrency, formatDate, roundMoney } from "@/lib/utils";
import { resolveCompanyIdentity, type ResolvedCompanyIdentity } from "@/lib/company-identity";
import { buildWhatsAppUrl, formatInvoiceWhatsAppMessage } from "@/lib/whatsapp";
import { createClient } from "@/lib/supabase/client";
import { useRealtimeRefresh } from "@/lib/supabase/realtime";
import { createReceiptVoucherAction } from "@/server/actions/finance";
import { createSalesInvoiceDraft, approveSalesInvoice, cancelReservationAction, editReservationAction } from "@/server/actions/sales";
import { getReservationInvoicePaidAmount } from "@/lib/reservation-accounting";
import { kgToTons, tonsToKg } from "@/lib/weight-conversion";

export default function ReservationQrViewPage() {
  const params = useParams();
  const router = useRouter();
  const identifier = params?.id as string;

  const [loading, setLoading] = useState(true);
  const [authorized, setAuthorized] = useState(false);
  const [isLoggedIn, setIsLoggedIn] = useState(false);
  const [reservation, setReservation] = useState<any>(null);
  const [companyIdentity, setCompanyIdentity] = useState<ResolvedCompanyIdentity | null>(null);
  const [receipts, setReceipts] = useState<any[]>([]);
  const [paymentMethods, setPaymentMethods] = useState<any[]>([]);
  const [cashboxes, setCashboxes] = useState<any[]>([]);
  const [printMode, setPrintMode] = useState<"A4" | "THERMAL">("A4");

  const [showPayModal, setShowPayModal] = useState(false);
  const [payAmount, setPayAmount] = useState(0);
  const [payMethodId, setPayMethodId] = useState("");
  const [proofFile, setProofFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);

  // Edit & Cancel Reservation State (Item 5)
  const [showEditModal, setShowEditModal] = useState(false);
  const [warehouses, setWarehouses] = useState<any[]>([]);
  const [products, setProducts] = useState<any[]>([]);
  const [productSizes, setProductSizes] = useState<any[]>([]);
  const [units, setUnits] = useState<any[]>([]);
  const [subCustomers, setSubCustomers] = useState<any[]>([]);
  const [editWarehouseId, setEditWarehouseId] = useState("");
  const [editSubCustomerId, setEditSubCustomerId] = useState("");
  const [editResDate, setEditResDate] = useState("");
  const [editExpiryDate, setEditExpiryDate] = useState("");
  const [editDiscount, setEditDiscount] = useState(0);
  const [editFreight, setEditFreight] = useState(0);
  const [editNotes, setEditNotes] = useState("");
  const [editLines, setEditLines] = useState<any[]>([]);
  const [editError, setEditError] = useState("");

  const [showCancelModal, setShowCancelModal] = useState(false);
  const [cancelReason, setCancelReason] = useState("");
  const [cancelRefundMode, setCancelRefundMode] = useState<"CREDIT_CUSTOMER" | "REFUND_CASH" | "NONE">("CREDIT_CUSTOMER");
  const [cancelCashboxId, setCancelCashboxId] = useState("");
  const [cancelError, setCancelError] = useState("");
  const [statusFeedback, setStatusFeedback] = useState<{ type: "success" | "error"; message: string } | null>(null);

  const loadReservation = async (silent = false, logScan = false) => {
    if (!silent) setLoading(true);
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
      setPayAmount(roundMoney(Math.max(0, Number(res.remaining_amount || 0))));

      // Log QR scan access into audit_logs
      if (logScan) {
        await supabase.from("audit_logs").insert({
          organization_id: res.organization_id,
          user_id: user.id,
          action: "QR_SCAN_RESERVATION",
          entity_name: "reservations",
          entity_id: res.id,
          new_values: { reservation_number: res.reservation_number },
        });
      }

      const [{ data: recs }, { data: methods }, { data: boxes }, { data: whs }, { data: prods }, { data: szs }, { data: un }, { data: subs }, { data: orgData }] = await Promise.all([
        supabase.from("receipts").select("*").eq("reservation_id", res.id).order("created_at", { ascending: false }),
        supabase.from("payment_methods").select("*").eq("is_active", true).order("sort_order"),
        supabase.from("cashboxes").select("id,name_ar,type,current_balance").eq("is_active", true).order("current_balance", { ascending: false }),
        supabase.from("warehouses").select("id,name_ar").eq("organization_id", res.organization_id).eq("is_active", true).order("name_ar"),
        supabase.from("products").select("id,name_ar,base_unit_id,current_sale_price").eq("organization_id", res.organization_id).eq("is_active", true).order("name_ar"),
        supabase.from("product_sizes").select("id,product_id,size_label").eq("organization_id", res.organization_id).eq("is_active", true).order("sort_order"),
        supabase.from("units").select("id,code,name_ar"),
        supabase.from("customers").select("id,name_ar").eq("parent_customer_id", res.customer_id).eq("is_active", true).order("name_ar"),
        supabase.from("organizations").select("name_ar, tax_number, commercial_reg, settings").eq("id", res.organization_id).maybeSingle(),
      ]);
      setCompanyIdentity(resolveCompanyIdentity(orgData));
      setReceipts(recs || []);
      setPaymentMethods(methods || []);
      setCashboxes(boxes || []);
      setWarehouses(whs || []);
      setProducts(prods || []);
      setProductSizes(szs || []);
      setUnits(un || []);
      setSubCustomers(subs || []);
      if (methods?.[0]) setPayMethodId(methods[0].id);
      if (boxes?.[0]) {
        const positive = boxes.find((b: any) => Number(b.current_balance || 0) > 0);
        setCancelCashboxId((positive || boxes[0]).id);
      }
    }

    setLoading(false);
  };

  useRealtimeRefresh(
    ["reservations", "reservation_lines", "receipts", "payment_methods", "cashboxes", "customers", "warehouses"],
    () => loadReservation(true),
    () => !showPayModal && !busy
  );

  useEffect(() => {
    if (identifier) void loadReservation(false, true);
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
        paid_amount: getReservationInvoicePaidAmount(reservation.id, Number(reservation.paid_amount || 0)),
        notes: `صرف محجوز سابقاً رقم ${reservation.reservation_number}`,
        lines: unfulfilled.map((rl: any) => {
          const remBase = Number(rl.base_quantity) - Number(rl.fulfilled_base_qty || 0);
          const factor = Number(rl.conversion_factor || 1);
          return {
            product_id: rl.product_id,
            product_size_id: rl.product_size_id || null,
            size_label_snap: rl.size_label_snap || null,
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
            line_notes: rl.line_notes || null,
            custom_price_override: Boolean(rl.is_scrap),
            source_reservation_line_id: rl.id,
          };
        }),
      });
      if (!invRes.success) throw new Error(invRes.message);
      const approveRes = await approveSalesInvoice(invRes.invoiceId);
      if (!approveRes.success) {
        throw new Error(approveRes.error || "تم إنشاء الفاتورة كمسودة ولكن تعذر اعتمادها.");
      }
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
      const recRes = await createReceiptVoucherAction({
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
      if (!recRes.success) {
        alert(recRes.message);
        return;
      }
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
      ? `https://construction-store-erp.vercel.app/reservations/${reservation.qr_token}`
      : `https://construction-store-erp.vercel.app/reservations/${reservation.qr_token}`;

  return (
    <div className="min-h-screen bg-gray-100 p-2.5 sm:p-4 md:p-8 print:p-0 print:bg-white text-gray-900 overflow-x-clip">
      {/* Toolbar */}
      <div className="max-w-4xl mx-auto mb-4 sm:mb-6 flex flex-col sm:flex-row sm:flex-wrap sm:items-center justify-between gap-3 print:hidden bg-white p-3 sm:p-4 rounded-xl border border-gray-200 shadow-xs">
        <button type="button" onClick={() => router.back()} className="flex items-center gap-1.5 text-xs font-bold text-gray-600 hover:text-gray-900">
          <ArrowRight className="w-4 h-4 shrink-0" />
          <span>العودة إلى الحجوزات</span>
        </button>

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
              <Button
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={() => {
                  setEditWarehouseId(reservation.warehouse_id || "");
                  setEditSubCustomerId(reservation.sub_customer_id || "");
                  setEditResDate(reservation.reservation_date || "");
                  setEditExpiryDate(reservation.expiry_date || "");
                  setEditDiscount(roundMoney(reservation.discount_amount));
                  setEditFreight(roundMoney(reservation.freight_charge));
                  setEditNotes(reservation.notes || "");
                  setEditError("");
                  setEditLines((reservation.lines || []).map((l: any) => ({
                    key: l.id,
                    product_id: l.product_id,
                    product_size_id: l.product_size_id || "",
                    size_label_snap: l.size_label_snap || "",
                    entered_quantity: Number(l.entered_quantity),
                    entered_unit_id: l.entered_unit_id,
                    conversion_factor: Number(l.conversion_factor || 1),
                    unit_price: roundMoney(l.unit_price_snap),
                    line_discount: roundMoney(l.line_discount),
                    weight_kg: l.weight_kg ? String(l.weight_kg) : "",
                    weight_tons: l.weight_kg ? String(kgToTons(Number(l.weight_kg))) : "",
                    line_notes: l.line_notes || "",
                    is_scrap: Boolean(l.is_scrap),
                  })));
                  setShowEditModal(true);
                }}
              >
                <span>تعديل الحجز</span>
              </Button>
              <Button size="sm" variant="dark" onClick={() => setShowPayModal(true)}>
                <Wallet className="w-4 h-4" />
                <span>سداد دفعة</span>
              </Button>
              <Button
                size="sm"
                variant="destructive"
                disabled={busy}
                onClick={() => {
                  setCancelReason("");
                  setCancelError("");
                  setCancelRefundMode(Number(reservation.paid_amount || 0) > 0 ? "CREDIT_CUSTOMER" : "NONE");
                  setShowCancelModal(true);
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
                remainingAmount: reservation.status === "CANCELLED" ? 0 : Number(reservation.remaining_amount),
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
      {statusFeedback && (
        <div role={statusFeedback.type === "error" ? "alert" : "status"} className={`max-w-4xl mx-auto mb-4 rounded-xl border px-4 py-3 text-xs font-bold print:hidden ${statusFeedback.type === "error" ? "border-rose-200 bg-rose-50 text-rose-800" : "border-emerald-200 bg-emerald-50 text-emerald-800"}`}>
          {statusFeedback.message}
        </div>
      )}
      <div className={`${printMode === "THERMAL" ? "max-w-[320px] p-4 text-[11px]" : "max-w-4xl p-4 sm:p-6 md:p-8"} mx-auto bg-white rounded-2xl border border-gray-200 shadow-lg print:border-none print:shadow-none`}>
        <div className="flex flex-col sm:flex-row sm:items-start justify-between border-b-2 border-nav pb-4 sm:pb-5 mb-4 sm:mb-5 gap-4">
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-brand font-extrabold text-[11px] sm:text-xs mb-1">
              <BookmarkCheck className="w-4 h-4 shrink-0" />
              <span>إيصال حجز كميات (لا يخصم من المخزون إلا عند الصرف بفاتورة)</span>
            </div>
            <h1 className="text-lg sm:text-xl font-black flex items-center gap-2 flex-wrap">
              {companyIdentity?.name && <span>{companyIdentity.name}</span>}
              <span className={`text-[11px] font-bold px-2.5 py-0.5 rounded-full border ${
                reservation.status === "CANCELLED"
                  ? "bg-rose-50 text-rose-700 border-rose-200"
                  : reservation.status === "COMPLETED"
                  ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                  : reservation.status === "PARTIAL_DELIVERY"
                  ? "bg-blue-50 text-blue-700 border-blue-200"
                  : "bg-amber-50 text-amber-700 border-amber-200"
              }`}>
                {reservation.status === "CANCELLED"
                  ? "ملغية"
                  : reservation.status === "COMPLETED"
                  ? "تم الصرف بالكامل"
                  : reservation.status === "PARTIAL_DELIVERY"
                  ? "صرف جزئي"
                  : "محجوز"}
              </span>
            </h1>
            {companyIdentity?.metaLine && (
              <p className="text-[11px] text-gray-500 font-semibold mt-0.5 break-words">{companyIdentity.metaLine}</p>
            )}
            <p className="text-xs text-gray-500 mt-1 break-words">
              العميل: <strong>{reservation.customer?.name_ar}</strong>
              {reservation.sub_customer?.name_ar ? ` (المستلم: ${reservation.sub_customer.name_ar})` : ""}
            </p>
            <p className="text-xs text-gray-500 break-words">رقم الحجز: <strong>{reservation.reservation_number}</strong> | التاريخ: {formatDate(reservation.reservation_date)}</p>
          </div>
          <div className="flex flex-col items-center self-center sm:self-start shrink-0">
            <QrCodeSvg value={qrUrl} size={printMode === "THERMAL" ? 80 : 100} />
            <span className="text-[9px] text-gray-400 mt-1">QR الحجز الآمن</span>
          </div>
        </div>

        {/* Mobile line item cards */}
        <div className="space-y-2.5 mb-5 sm:hidden print:hidden">
          {(reservation.lines || []).map((l: any) => {
            const remBase = Math.max(0, Number(l.base_quantity) - Number(l.fulfilled_base_qty || 0));
            return (
              <div key={l.id} className="rounded-xl border border-gray-200 bg-gray-50/60 p-3 text-xs space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <div className="font-bold text-gray-900 min-w-0">
                    {l.product_name_snap}
                    {l.size_label_snap && <span className="block text-[10px] text-blue-700">المقاس: {l.size_label_snap}</span>}
                    {l.line_notes && <span className="block text-[10px] text-gray-500">ملاحظة: {l.line_notes}</span>}
                    {l.bars_count || l.weight_kg ? (
                      <span className="block text-[10px] text-gray-500">
                        {l.bars_count ? `${l.bars_count} سيخ` : ""}{l.bars_count && l.weight_kg ? " / " : ""}{l.weight_kg ? `${l.weight_kg} كجم (${kgToTons(Number(l.weight_kg))} طن)` : ""}
                      </span>
                    ) : null}
                  </div>
                  <strong className="font-black text-gray-900 shrink-0">{formatCurrency(Number(l.total_line_amount))}</strong>
                </div>
                <div className="grid grid-cols-3 gap-2 rounded-lg bg-white p-2 border border-gray-200 text-center">
                  <div>
                    <span className="block text-[10px] text-gray-500">المحجوز</span>
                    <strong className="font-bold">{l.entered_quantity} {l.unit?.name_ar}</strong>
                  </div>
                  <div>
                    <span className="block text-[10px] text-gray-500">المصروف</span>
                    <strong className="font-bold text-emerald-700">{l.fulfilled_base_qty || 0}</strong>
                  </div>
                  <div>
                    <span className="block text-[10px] text-gray-500">المتبقي</span>
                    <strong className="font-bold text-brand">{remBase}</strong>
                  </div>
                </div>
              </div>
            );
          })}
        </div>

        {/* Desktop / Print Table */}
        <div className="hidden sm:block print:block overflow-x-auto mb-6">
        <table className="w-full text-right text-xs border-collapse">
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
                    {l.size_label_snap && <span className="block text-[10px] text-blue-700">المقاس: {l.size_label_snap}</span>}
                    {l.line_notes && <span className="block text-[10px] text-gray-500">ملاحظة: {l.line_notes}</span>}
                    {l.bars_count || l.weight_kg ? (
                      <span className="block text-[10px] text-gray-500">
                        {l.bars_count ? `${l.bars_count} سيخ` : ""}{l.bars_count && l.weight_kg ? " / " : ""}{l.weight_kg ? `${l.weight_kg} كجم (${kgToTons(Number(l.weight_kg))} طن)` : ""}
                      </span>
                    ) : null}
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
        </div>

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
            <div className="flex justify-between text-rose-600 font-black border-t pt-1">
              <span>المتبقي:</span>
              <span>{formatCurrency(reservation.status === "CANCELLED" ? 0 : Number(reservation.remaining_amount))}</span>
            </div>
          </div>
        </div>
      </div>

      {showEditModal && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4 print:hidden">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setBusy(true);
              setEditError("");
              const res = await editReservationAction({
                reservation_id: reservation.id,
                warehouse_id: editWarehouseId,
                sub_customer_id: editSubCustomerId || null,
                reservation_date: editResDate,
                expiry_date: editExpiryDate || null,
                discount_amount: editDiscount,
                freight_charge: editFreight,
                notes: editNotes,
                lines: editLines.map((l) => ({
                  product_id: l.product_id,
                  product_size_id: l.product_size_id || null,
                  size_label_snap: l.size_label_snap || null,
                  entered_quantity: Number(l.entered_quantity),
                  entered_unit_id: l.entered_unit_id,
                  conversion_factor: Number(l.conversion_factor || 1),
                  base_quantity: Number((l.entered_quantity * (l.conversion_factor || 1)).toFixed(3)),
                  unit_price: Number(l.unit_price),
                  line_discount: Number(l.line_discount || 0),
                  weight_kg: l.weight_kg ? Number(l.weight_kg) : null,
                  line_notes: l.line_notes || null,
                  is_scrap: Boolean(l.is_scrap),
                })),
              });
              setBusy(false);
              if (!res.success) {
                setEditError(res.message);
                return;
              }
              setShowEditModal(false);
              await loadReservation();
              const editMsg = `تم حفظ تعديل الحجز ${reservation.reservation_number} وتحديث الكميات المحجوزة بنجاح.`;
              setStatusFeedback({ type: "success", message: editMsg });
              alert(editMsg);
            }}
            className="bg-white rounded-2xl p-6 max-w-4xl w-full max-h-[90vh] overflow-y-auto space-y-4 text-xs shadow-2xl"
          >
            <div className="flex justify-between items-center border-b pb-3">
              <h3 className="font-extrabold text-base">تعديل بيانات الحجز — {reservation.reservation_number}</h3>
              <button type="button" onClick={() => setShowEditModal(false)}><XCircle className="w-5 h-5" /></button>
            </div>
            {editError && <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 p-3 font-bold text-rose-800">{editError}</p>}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div>
                <label className="block font-bold mb-1">المخزن</label>
                <select value={editWarehouseId} onChange={(e) => setEditWarehouseId(e.target.value)} className="w-full h-9 px-2 border rounded-lg font-bold">
                  {warehouses.map((w) => <option key={w.id} value={w.id}>{w.name_ar}</option>)}
                </select>
              </div>
              <div>
                <label className="block font-bold mb-1">الحساب الفرعي</label>
                <select value={editSubCustomerId} onChange={(e) => setEditSubCustomerId(e.target.value)} className="w-full h-9 px-2 border rounded-lg font-bold">
                  <option value="">بدون حساب فرعي</option>
                  {subCustomers.map((sc) => <option key={sc.id} value={sc.id}>{sc.name_ar}</option>)}
                </select>
              </div>
              <div>
                <label className="block font-bold mb-1">تاريخ الحجز</label>
                <input type="date" value={editResDate} onChange={(e) => setEditResDate(e.target.value)} className="w-full h-9 px-2 border rounded-lg font-bold" />
              </div>
              <div>
                <label className="block font-bold mb-1">تاريخ الانتهاء</label>
                <input type="date" value={editExpiryDate} onChange={(e) => setEditExpiryDate(e.target.value)} className="w-full h-9 px-2 border rounded-lg font-bold" />
              </div>
            </div>

            <div className="space-y-2 border-t pt-3">
              <div className="flex justify-between items-center">
                <strong className="text-sm">بنود الحجز</strong>
                <Button
                  type="button"
                  size="sm"
                  variant="soft"
                  onClick={() => {
                    const p = products[0];
                    if (!p) return;
                    const firstSz = productSizes.find((s) => s.product_id === p.id);
                    setEditLines((prev) => [...prev, {
                      key: `new-${Date.now()}`,
                      product_id: p.id,
                      product_size_id: firstSz?.id || "",
                      size_label_snap: firstSz?.size_label || "",
                      entered_quantity: 1,
                      entered_unit_id: p.base_unit_id,
                      conversion_factor: 1,
                      unit_price: roundMoney(p.current_sale_price),
                      line_discount: 0,
                      weight_kg: "",
                      weight_tons: "",
                      line_notes: "",
                      is_scrap: false,
                    }]);
                  }}
                >
                  إضافة بند
                </Button>
              </div>
              {editLines.map((l) => {
                const lineSizes = productSizes.filter((s) => s.product_id === l.product_id);
                return (
                  <div key={l.key} className="grid grid-cols-2 sm:grid-cols-7 gap-2 p-2.5 bg-gray-50 rounded-xl border items-end">
                    <div className="sm:col-span-2">
                      <label className="block text-[10px] font-bold mb-1">الصنف</label>
                      <select
                        value={l.product_id}
                        onChange={(e) => {
                          const p = products.find((x) => x.id === e.target.value);
                          const sz = productSizes.find((s) => s.product_id === e.target.value);
                          setEditLines((prev) => prev.map((r) => r.key === l.key ? { ...r, product_id: e.target.value, product_size_id: sz?.id || "", size_label_snap: sz?.size_label || "", entered_unit_id: p?.base_unit_id || r.entered_unit_id, unit_price: roundMoney(p?.current_sale_price) } : r));
                        }}
                        className="w-full h-8 px-2 bg-white border rounded font-bold"
                      >
                        {products.map((p) => <option key={p.id} value={p.id}>{p.name_ar}</option>)}
                      </select>
                    </div>
                    <div>
                      <label className="block text-[10px] font-bold mb-1">الكمية</label>
                      <NumericInput step="0.001" min="0.001" value={l.entered_quantity} onChange={(e) => setEditLines((prev) => prev.map((r) => r.key === l.key ? { ...r, entered_quantity: Number(e.target.value) } : r))} className="w-full h-8 px-2 bg-white border rounded font-bold text-center" />
                    </div>
                    <div>
                      <label className="block text-[10px] font-bold mb-1">طن ⇄ كجم</label>
                      <div className="grid grid-cols-2 gap-1">
                        <NumericInput step="0.001" placeholder="طن" value={l.weight_tons || ""} onChange={(e) => { const t = e.target.value; setEditLines((prev) => prev.map((r) => r.key === l.key ? { ...r, weight_tons: t, weight_kg: t ? String(tonsToKg(Number(t))) : "" } : r)); }} className="w-full h-8 px-1 bg-white border rounded text-center" />
                        <NumericInput step="1" placeholder="كجم" value={l.weight_kg || ""} onChange={(e) => { const k = e.target.value; setEditLines((prev) => prev.map((r) => r.key === l.key ? { ...r, weight_kg: k, weight_tons: k ? String(kgToTons(Number(k))) : "" } : r)); }} className="w-full h-8 px-1 bg-white border rounded text-center" />
                      </div>
                    </div>
                    <div>
                      <label className="block text-[10px] font-bold mb-1">السعر</label>
                      <NumericInput step="0.5" value={roundMoney(l.unit_price)} onChange={(e) => setEditLines((prev) => prev.map((r) => r.key === l.key ? { ...r, unit_price: roundMoney(e.target.value) } : r))} className="w-full h-8 px-2 bg-white border rounded font-bold text-center" />
                    </div>
                    <div>
                      <label className="block text-[10px] font-bold mb-1">المقاس</label>
                      <select value={l.product_size_id} onChange={(e) => { const sz = lineSizes.find((s) => s.id === e.target.value); setEditLines((prev) => prev.map((r) => r.key === l.key ? { ...r, product_size_id: e.target.value, size_label_snap: sz?.size_label || "" } : r)); }} className="w-full h-8 px-2 bg-white border rounded font-bold">
                        <option value="">-</option>
                        {lineSizes.map((s) => <option key={s.id} value={s.id}>{s.size_label}</option>)}
                      </select>
                    </div>
                    <div>
                      <label className="block text-[10px] font-bold mb-1">ملاحظات</label>
                      <input type="text" value={l.line_notes} onChange={(e) => setEditLines((prev) => prev.map((r) => r.key === l.key ? { ...r, line_notes: e.target.value } : r))} className="w-full h-8 px-2 bg-white border rounded" />
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 border-t pt-3">
              <div>
                <label className="block font-bold mb-1">الخصم</label>
                <NumericInput min="0" step="0.01" value={roundMoney(editDiscount)} onChange={(e) => setEditDiscount(roundMoney(e.target.value))} className="w-full h-9 px-2 border rounded-lg font-bold" />
              </div>
              <div>
                <label className="block font-bold mb-1">النولون والمشال</label>
                <NumericInput min="0" step="0.01" value={roundMoney(editFreight)} onChange={(e) => setEditFreight(roundMoney(e.target.value))} className="w-full h-9 px-2 border rounded-lg font-bold" />
              </div>
              <div>
                <label className="block font-bold mb-1">ملاحظات الحجز</label>
                <input type="text" value={editNotes} onChange={(e) => setEditNotes(e.target.value)} className="w-full h-9 px-2 border rounded-lg" />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="outline" onClick={() => setShowEditModal(false)}>إلغاء</Button>
              <Button type="submit" disabled={busy}>{busy ? "جاري الحفظ..." : "حفظ تعديل الحجز"}</Button>
            </div>
          </form>
        </div>
      )}

      {showCancelModal && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4 print:hidden">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setBusy(true);
              setCancelError("");
              const res = await cancelReservationAction({
                reservationId: reservation.id,
                reason: cancelReason,
                refundMode: cancelRefundMode,
                cashboxId: cancelRefundMode === "REFUND_CASH" ? cancelCashboxId || null : null,
              });
              setBusy(false);
              if (!res.success) {
                setCancelError(res.message);
                return;
              }
              setShowCancelModal(false);
              await loadReservation();
              const cancelMsg = `تم إلغاء الحجز ${reservation.reservation_number} (الحالة الآن: ملغية) وتم تحرير الكميات المحجوزة للمتاح للبيع.`;
              setStatusFeedback({ type: "success", message: cancelMsg });
              alert(cancelMsg);
            }}
            className="bg-white rounded-2xl p-6 max-w-md w-full space-y-4 text-xs shadow-2xl"
          >
            <h3 className="font-extrabold text-base text-rose-800">إلغاء الحجز {reservation.reservation_number}</h3>
            {cancelError && <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 p-2.5 font-bold text-rose-800">{cancelError}</p>}
            {Number(reservation.paid_amount || 0) > 0 && (
              <div className="space-y-2 rounded-xl border bg-amber-50 p-3">
                <p className="font-bold text-amber-900">توجد دفعة مسجلة على الحجز: {formatCurrency(Number(reservation.paid_amount))}</p>
                <label className="block font-bold">كيف تُسوّى الدفعة المدفوعة؟</label>
                <select value={cancelRefundMode} onChange={(e) => setCancelRefundMode(e.target.value as any)} className="w-full h-9 px-2 bg-white border rounded-lg font-bold">
                  <option value="CREDIT_CUSTOMER">إبقاء المبلغ كرصيد دائن للعميل</option>
                  <option value="REFUND_CASH">رد المبلغ نقداً/بنكياً من الخزينة</option>
                </select>
                {cancelRefundMode === "REFUND_CASH" && (
                  <>
                    <select value={cancelCashboxId} onChange={(e) => setCancelCashboxId(e.target.value)} className="w-full h-9 px-2 bg-white border rounded-lg font-bold">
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
                      const sel = cashboxes.find((b) => b.id === cancelCashboxId);
                      const avail = Number(sel?.current_balance || 0);
                      const paid = Number(reservation.paid_amount || 0);
                      if (!sel || (avail > 0 && paid <= avail)) return null;
                      return (
                        <p role="alert" className="rounded-lg border border-rose-300 bg-rose-50 px-2.5 py-1.5 text-[11px] font-bold text-rose-800">
                          رصيد «{sel.name_ar}» المتاح ({formatCurrency(avail)}) لا يكفي لرد عربون الحجز ({formatCurrency(paid)}).
                        </p>
                      );
                    })()}
                  </>
                )}
              </div>
            )}
            <div>
              <label className="block font-bold mb-1">سبب الإلغاء *</label>
              <textarea required minLength={3} rows={3} value={cancelReason} onChange={(e) => setCancelReason(e.target.value)} className="w-full p-2.5 border rounded-lg" placeholder="اكتب سبب إلغاء الحجز..." />
            </div>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => setShowCancelModal(false)}>تراجع</Button>
              <Button
                type="submit"
                variant="destructive"
                disabled={
                  busy ||
                  (Number(reservation.paid_amount || 0) > 0 &&
                    cancelRefundMode === "REFUND_CASH" &&
                    (() => {
                      const sel = cashboxes.find((b) => b.id === cancelCashboxId);
                      const avail = Number(sel?.current_balance || 0);
                      return !sel || avail <= 0 || Number(reservation.paid_amount || 0) > avail;
                    })())
                }
              >
                {busy ? "جاري الإلغاء..." : "تأكيد إلغاء الحجز"}
              </Button>
            </div>
          </form>
        </div>
      )}

      {showPayModal && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4 print:hidden">
          <form onSubmit={handlePayInstallment} className="bg-white rounded-2xl p-6 max-w-md w-full space-y-4">
            <h3 className="font-extrabold text-base">تسجيل دفعة جزئية أو كلية للحجز</h3>
            <div>
              <label className="block text-xs font-bold mb-1">المبلغ</label>
              <NumericInput step="0.01" required value={roundMoney(payAmount)} onChange={(e) => setPayAmount(roundMoney(e.target.value))} className="w-full h-10 px-3 border rounded-lg font-extrabold" />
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
