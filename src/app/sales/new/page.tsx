"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowRight,
  PlusCircle,
  Trash2,
  CheckCircle2,
  Save,
  AlertTriangle,
  Building,
  User,
  Calendar,
  CreditCard,
  Truck,
  Upload,
  BookmarkCheck,
  Scale,
  Wrench,
  Layers,
} from "lucide-react";
import { AppShell } from "@/components/layout/app-shell";
import { Button } from "@/components/ui/button";
import { formatCurrency } from "@/lib/utils";
import {
  createSalesInvoiceDraft,
  approveSalesInvoice,
  createReservationAction,
} from "@/server/actions/sales";
import { createReceiptVoucherAction } from "@/server/actions/finance";
import { createClient } from "@/lib/supabase/client";

interface UnitOption {
  id: string;
  code: string;
  name_ar: string;
}

interface ProductOption {
  id: string;
  code: string;
  name: string;
  baseUnitId: string;
  baseUnitCode: string;
  baseUnitName: string;
  defaultPrice: number;
  wholesalePrice: number;
  vipPrice: number;
  steelDiameterMm: number | null;
  nominalWeightPerM: number | null;
  bagWeightKg: number | null;
}

interface CustomerOption {
  id: string;
  name: string;
  phone: string;
  nationalId: string;
  parentId: string | null;
  creditLimit: number;
  currentBalance: number;
  subCreditLimit: number;
  printPref: "PARENT_ONLY" | "PARENT_AND_SUB";
  tier: string;
}

interface PaymentMethodOption {
  id: string;
  code: string;
  name_ar: string;
  method_type: string;
  cashbox_id: string | null;
  requires_proof_image: boolean;
  requires_verification: boolean;
  account_details: string | null;
}

interface FormLineItem {
  key: string;
  productId: string;
  enteredQty: number;
  enteredUnitId: string;
  enteredUnitCode: string;
  conversionFactor: number;
  barsCount: string;
  weightKg: string;
  unitPrice: number;
  discount: number;
  isScrap: boolean;
  scrapReason: string;
  customPriceOverride: boolean;
  sourceReservationLineId?: string | null;
}

const ORG_ID = "a0000000-0000-0000-0000-000000000001";
const BRANCH_ID = "b0000000-0000-0000-0000-000000000001";

export default function NewSalesInvoicePage() {
  const router = useRouter();

  const [docMode, setDocMode] = useState<"INVOICE" | "RESERVATION">("INVOICE");
  const [availableProducts, setAvailableProducts] = useState<ProductOption[]>([]);
  const [availableCustomers, setAvailableCustomers] = useState<CustomerOption[]>([]);
  const [availableWarehouses, setAvailableWarehouses] = useState<{ id: string; name: string; is_scrap_yard: boolean }[]>([]);
  const [unitsList, setUnitsList] = useState<UnitOption[]>([]);
  const [paymentMethods, setPaymentMethods] = useState<PaymentMethodOption[]>([]);
  const [cashboxes, setCashboxes] = useState<{ id: string; name_ar: string; type: string }[]>([]);
  const [customerReservations, setCustomerReservations] = useState<any[]>([]);

  const [warehouseId, setWarehouseId] = useState("");
  const [selectedCustomerId, setSelectedCustomerId] = useState("");
  const [customerSearchTerm, setCustomerSearchTerm] = useState("");
  const [printCustomerMode, setPrintCustomerMode] = useState<"PARENT_ONLY" | "PARENT_AND_SUB">("PARENT_AND_SUB");

  const [docDate, setDocDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [expiryDate, setExpiryDate] = useState(() => new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10));
  const [paymentType, setPaymentType] = useState<"CASH" | "CREDIT" | "SPLIT">("CASH");
  const [selectedPayMethodId, setSelectedPayMethodId] = useState("");
  const [proofFile, setProofFile] = useState<File | null>(null);
  const [uploadingProof, setUploadingProof] = useState(false);

  const [invoiceDiscount, setInvoiceDiscount] = useState(0);
  const [freightCharge, setFreightCharge] = useState(0);
  const [paidAmount, setPaidAmount] = useState(0);
  const [isDirectDropship, setIsDirectDropship] = useState(false);
  const [sourceReservationId, setSourceReservationId] = useState<string | null>(null);
  const [notes, setNotes] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);

  const [lines, setLines] = useState<FormLineItem[]>([]);

  useEffect(() => {
    const supabase = createClient();

    const loadOptions = async () => {
      const [
        { data: warehouses },
        { data: customers },
        { data: products },
        { data: units },
        { data: methods },
        { data: boxes },
      ] = await Promise.all([
        supabase.from("warehouses").select("id,name_ar,is_scrap_yard").eq("is_active", true).order("name_ar"),
        supabase
          .from("customers")
          .select("id,name_ar,phone,national_id,parent_customer_id,credit_limit,current_balance,sub_credit_limit,invoice_print_preference,customer_tier")
          .eq("is_active", true)
          .order("name_ar"),
        supabase
          .from("products")
          .select("id,code,name_ar,base_unit_id,current_sale_price,wholesale_price,vip_price,steel_diameter_mm,nominal_weight_per_m,bag_weight_kg")
          .eq("is_active", true)
          .order("name_ar"),
        supabase.from("units").select("id,code,name_ar").order("name_ar"),
        supabase.from("payment_methods").select("*").eq("is_active", true).order("sort_order"),
        supabase.from("cashboxes").select("id,name_ar,type").eq("is_active", true),
      ]);

      const uList = (units || []) as UnitOption[];
      setUnitsList(uList);
      const unitMap = new Map(uList.map((u) => [u.id, u]));

      const productOptions: ProductOption[] = (products || []).map((p: any) => {
        const u = unitMap.get(p.base_unit_id);
        return {
          id: p.id,
          code: p.code,
          name: p.name_ar,
          baseUnitId: p.base_unit_id,
          baseUnitCode: u?.code || "UNIT",
          baseUnitName: u?.name_ar || "",
          defaultPrice: Number(p.current_sale_price || 0),
          wholesalePrice: Number(p.wholesale_price || p.current_sale_price || 0),
          vipPrice: Number(p.vip_price || p.current_sale_price || 0),
          steelDiameterMm: p.steel_diameter_mm ? Number(p.steel_diameter_mm) : null,
          nominalWeightPerM: p.nominal_weight_per_m ? Number(p.nominal_weight_per_m) : null,
          bagWeightKg: p.bag_weight_kg ? Number(p.bag_weight_kg) : null,
        };
      });

      const custOptions: CustomerOption[] = (customers || []).map((c: any) => ({
        id: c.id,
        name: c.name_ar,
        phone: c.phone,
        nationalId: c.national_id || "",
        parentId: c.parent_customer_id || null,
        creditLimit: Number(c.credit_limit || 0),
        currentBalance: Number(c.current_balance || 0),
        subCreditLimit: Number(c.sub_credit_limit || 0),
        printPref: (c.invoice_print_preference || "PARENT_AND_SUB") as "PARENT_ONLY" | "PARENT_AND_SUB",
        tier: c.customer_tier || "RETAIL",
      }));

      setAvailableWarehouses((warehouses || []).map((w: any) => ({ id: w.id, name: w.name_ar, is_scrap_yard: Boolean(w.is_scrap_yard) })));
      setAvailableCustomers(custOptions);
      setAvailableProducts(productOptions);
      setPaymentMethods((methods || []) as PaymentMethodOption[]);
      setCashboxes(boxes || []);

      if (warehouses?.[0]) setWarehouseId(warehouses[0].id);
      if (custOptions[0]) setSelectedCustomerId(custOptions[0].id);
      if (methods?.[0]) setSelectedPayMethodId(methods[0].id);

      if (productOptions[0]) {
        const first = productOptions[0];
        setLines([
          {
            key: `line-${Date.now()}`,
            productId: first.id,
            enteredQty: 1,
            enteredUnitId: first.baseUnitId,
            enteredUnitCode: first.baseUnitCode,
            conversionFactor: 1,
            barsCount: "",
            weightKg: "",
            unitPrice: first.defaultPrice,
            discount: 0,
            isScrap: false,
            scrapReason: "",
            customPriceOverride: false,
          },
        ]);
      }
    };

    void loadOptions();
  }, []);

  // Resolve chosen customer & parent billing customer
  const chosenCustomer = availableCustomers.find((c) => c.id === selectedCustomerId);
  const parentCustomer = chosenCustomer?.parentId
    ? availableCustomers.find((c) => c.id === chosenCustomer.parentId)
    : chosenCustomer;

  // Fetch active reservations for billing customer whenever customer changes
  useEffect(() => {
    const billingId = parentCustomer?.id;
    if (!billingId) {
      setCustomerReservations([]);
      return;
    }
    const supabase = createClient();
    supabase
      .from("reservations")
      .select("id, reservation_number, reservation_date, warehouse_id, total_amount, paid_amount, status, reservation_lines(*)")
      .eq("customer_id", billingId)
      .in("status", ["RESERVED", "PARTIAL_DELIVERY"])
      .order("reservation_date", { ascending: false })
      .then(({ data }) => setCustomerReservations(data || []));
  }, [parentCustomer?.id]);

  // Compute conversion factor between entered unit and product's base unit
  const computeUnitFactor = (prod: ProductOption, targetUnitCode: string): number => {
    if (targetUnitCode === prod.baseUnitCode) return 1;
    // Steel (base TON) <-> KG
    if (prod.baseUnitCode === "TON" && targetUnitCode === "KG") return 0.001;
    if (prod.baseUnitCode === "KG" && targetUnitCode === "TON") return 1000;
    // Cement (base BAG 50kg) <-> TON / KG
    const bagKg = prod.bagWeightKg || 50;
    const bagsPerTon = 1000 / bagKg;
    if (prod.baseUnitCode === "BAG" && targetUnitCode === "TON") return bagsPerTon; // 1 TON = 20 BAG
    if (prod.baseUnitCode === "BAG" && targetUnitCode === "KG") return 1 / bagKg;
    if (prod.baseUnitCode === "TON" && targetUnitCode === "BAG") return 1 / bagsPerTon;
    return 1;
  };

  // Price per entered unit
  const computePriceForUnit = (prod: ProductOption, targetUnitCode: string): number => {
    const factor = computeUnitFactor(prod, targetUnitCode);
    const tierPrice =
      parentCustomer?.tier === "VIP"
        ? prod.vipPrice
        : parentCustomer?.tier === "WHOLESALE"
        ? prod.wholesalePrice
        : prod.defaultPrice;
    return Number((tierPrice * factor).toFixed(2));
  };

  const handleLoadFromReservation = (res: any) => {
    setDocMode("INVOICE");
    setSourceReservationId(res.id);
    if (res.warehouse_id) setWarehouseId(res.warehouse_id);

    const pendingLines = (res.reservation_lines || []).filter(
      (rl: any) => Number(rl.base_quantity) > Number(rl.fulfilled_base_qty || 0)
    );
    if (pendingLines.length === 0) {
      alert("تم صرف كامل كميات هذا الحجز مسبقاً.");
      return;
    }

    setLines(
      pendingLines.map((rl: any, idx: number) => {
        const remBase = Number(rl.base_quantity) - Number(rl.fulfilled_base_qty || 0);
        const factor = Number(rl.conversion_factor || 1);
        const enteredRem = Number((remBase / factor).toFixed(3));
        const unitObj = unitsList.find((u) => u.id === rl.entered_unit_id);
        return {
          key: `res-line-${idx}-${Date.now()}`,
          productId: rl.product_id,
          enteredQty: enteredRem,
          enteredUnitId: rl.entered_unit_id,
          enteredUnitCode: unitObj?.code || "TON",
          conversionFactor: factor,
          barsCount: rl.bars_count ? String(rl.bars_count) : "",
          weightKg: rl.weight_kg ? String(rl.weight_kg) : "",
          unitPrice: Number(rl.unit_price_snap),
          discount: 0,
          isScrap: Boolean(rl.is_scrap),
          scrapReason: rl.scrap_reason || "",
          customPriceOverride: Boolean(rl.is_scrap),
          sourceReservationLineId: rl.id,
        };
      })
    );
    setNotes((prev) => `${prev ? prev + " | " : ""}صرف من الحجز رقم ${res.reservation_number}`);
  };

  const handleAddLine = () => {
    const first = availableProducts[0];
    if (!first) return;
    setLines((prev) => [
      ...prev,
      {
        key: `line-${Date.now()}-${Math.random()}`,
        productId: first.id,
        enteredQty: 1,
        enteredUnitId: first.baseUnitId,
        enteredUnitCode: first.baseUnitCode,
        conversionFactor: 1,
        barsCount: "",
        weightKg: "",
        unitPrice: first.defaultPrice,
        discount: 0,
        isScrap: false,
        scrapReason: "",
        customPriceOverride: false,
      },
    ]);
  };

  const handleRemoveLine = (key: string) => {
    if (lines.length <= 1) return;
    setLines(lines.filter((l) => l.key !== key));
  };

  const updateLineField = (key: string, patch: Partial<FormLineItem>) => {
    setLines((prev) =>
      prev.map((item) => {
        if (item.key !== key) return item;
        const next = { ...item, ...patch };
        const prod = availableProducts.find((p) => p.id === next.productId);
        if (!prod) return next;

        if (patch.productId) {
          next.enteredUnitId = prod.baseUnitId;
          next.enteredUnitCode = prod.baseUnitCode;
          next.conversionFactor = 1;
          next.barsCount = "";
          next.weightKg = "";
          if (!next.customPriceOverride) {
            next.unitPrice = computePriceForUnit(prod, prod.baseUnitCode);
          }
        }

        if (patch.enteredUnitId && !patch.productId) {
          const u = unitsList.find((x) => x.id === patch.enteredUnitId);
          if (u) {
            next.enteredUnitCode = u.code;
            next.conversionFactor = computeUnitFactor(prod, u.code);
            if (!next.customPriceOverride) {
              next.unitPrice = computePriceForUnit(prod, u.code);
            }
          }
        }

        // Steel dual calculation helper: when bars count is edited, auto-estimate weight if diameter is set
        if (patch.barsCount !== undefined && prod.steelDiameterMm) {
          const bars = parseInt(patch.barsCount || "0", 10);
          if (bars > 0) {
            const weightPerBarKg = prod.nominalWeightPerM
              ? prod.nominalWeightPerM * 12
              : 0.006165 * prod.steelDiameterMm * prod.steelDiameterMm * 12;
            const totalKg = Number((bars * weightPerBarKg).toFixed(2));
            next.weightKg = String(totalKg);
            if (next.enteredUnitCode === "TON") {
              next.enteredQty = Number((totalKg / 1000).toFixed(3));
            } else if (next.enteredUnitCode === "KG") {
              next.enteredQty = totalKg;
            }
          }
        }

        // When weight_kg is explicitly typed, sync enteredQty if TON/KG/BAG
        if (patch.weightKg !== undefined) {
          const wKg = parseFloat(patch.weightKg || "0");
          if (wKg > 0) {
            if (next.enteredUnitCode === "TON") next.enteredQty = Number((wKg / 1000).toFixed(3));
            else if (next.enteredUnitCode === "KG") next.enteredQty = wKg;
            else if (next.enteredUnitCode === "BAG" && prod.bagWeightKg) {
              next.enteredQty = Number((wKg / prod.bagWeightKg).toFixed(2));
            }
          }
        }

        return next;
      })
    );
  };

  const subtotal = lines.reduce(
    (sum, l) => sum + Math.max(0, l.enteredQty * l.unitPrice - (l.discount || 0)),
    0
  );
  const totalAmount = Math.max(0, subtotal - invoiceDiscount + freightCharge);
  const remainingBalance = Math.max(0, totalAmount - paidAmount);

  useEffect(() => {
    if (paymentType === "CASH") setPaidAmount(totalAmount);
    else if (paymentType === "CREDIT") setPaidAmount(0);
  }, [paymentType, totalAmount]);

  const activePayMethod = paymentMethods.find((m) => m.id === selectedPayMethodId);

  const uploadProofImageIfPresent = async (): Promise<string | null> => {
    if (!proofFile) return null;
    setUploadingProof(true);
    try {
      const supabase = createClient();
      const ext = proofFile.name.split(".").pop() || "jpg";
      const fileName = `proofs/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
      const { error } = await supabase.storage.from("erp-documents").upload(fileName, proofFile);
      if (error) throw error;
      return fileName;
    } finally {
      setUploadingProof(false);
    }
  };

  const handleSubmit = async (approveImmediately: boolean) => {
    if (!selectedCustomerId) {
      alert("يرجى اختيار العميل أولاً");
      return;
    }
    if (activePayMethod?.requires_proof_image && paidAmount > 0 && !proofFile) {
      if (!confirm("طريقة الدفع المختارة يُفضّل معها إرفاق صورة إيصال/تحويل. هل تريد المتابعة بدون صورة؟")) {
        return;
      }
    }

    setIsSubmitting(true);
    try {
      const proofPath = await uploadProofImageIfPresent();

      const payloadLines = lines.map((l) => ({
        product_id: l.productId,
        entered_quantity: Number(l.enteredQty),
        entered_unit_id: l.enteredUnitId,
        conversion_factor: l.conversionFactor || 1,
        base_quantity: Number((l.enteredQty * (l.conversionFactor || 1)).toFixed(3)),
        unit_price: Number(l.unitPrice),
        line_discount: Number(l.discount || 0),
        bars_count: l.barsCount ? parseInt(l.barsCount, 10) : null,
        weight_kg: l.weightKg ? parseFloat(l.weightKg) : null,
        is_scrap: l.isScrap,
        scrap_reason: l.scrapReason || null,
        custom_price_override: l.customPriceOverride,
        source_reservation_line_id: l.sourceReservationLineId || null,
      }));

      if (docMode === "RESERVATION") {
        const res = await createReservationAction({
          organization_id: ORG_ID,
          branch_id: BRANCH_ID,
          warehouse_id: warehouseId,
          customer_id: parentCustomer?.id || selectedCustomerId,
          sub_customer_id: chosenCustomer?.parentId ? chosenCustomer.id : null,
          reservation_date: docDate,
          expiry_date: expiryDate || null,
          discount_amount: invoiceDiscount,
          freight_charge: freightCharge,
          paid_amount: paidAmount,
          notes,
          lines: payloadLines,
        });

        // Issue separate payment receipt if deposit paid
        if (paidAmount > 0 && res.reservation) {
          const cashboxId = activePayMethod?.cashbox_id || cashboxes[0]?.id;
          if (cashboxId) {
            await createReceiptVoucherAction({
              organization_id: ORG_ID,
              cashbox_id: cashboxId,
              customer_id: parentCustomer?.id || selectedCustomerId,
              reservation_id: res.reservation.id,
              payment_method_id: activePayMethod?.id || null,
              receipt_date: docDate,
              amount: paidAmount,
              payment_method: activePayMethod?.code || "CASH",
              proof_image_url: proofPath,
              requires_verification: Boolean(activePayMethod?.requires_verification),
              total_required_snapshot: totalAmount,
              previously_paid_snapshot: 0,
              notes: `عربون/دفعة حجز رقم ${res.reservation.reservation_number}`,
            });
          }
        }

        alert(`تم تسجيل الحجز رقم ${res.reservation.reservation_number} بنجاح (لم يُخصم من المخزون الفعلي لحين التحويل لفاتورة بيع)`);
        router.push(`/reservations/${res.reservation.id}`);
        return;
      }

      // INVOICE MODE
      const res = await createSalesInvoiceDraft({
        organization_id: ORG_ID,
        branch_id: BRANCH_ID,
        warehouse_id: warehouseId,
        customer_id: parentCustomer?.id || selectedCustomerId,
        sub_customer_id: chosenCustomer?.parentId ? chosenCustomer.id : null,
        print_customer_mode: printCustomerMode,
        source_reservation_id: sourceReservationId,
        payment_method_id: activePayMethod?.id || null,
        is_direct_dropship: isDirectDropship,
        invoice_date: docDate,
        payment_type: paymentType,
        discount_amount: invoiceDiscount,
        paid_amount: activePayMethod?.requires_verification ? 0 : paidAmount,
        freight_charge: freightCharge,
        notes,
        lines: payloadLines,
      });

      if (approveImmediately) {
        await approveSalesInvoice(res.invoiceId);
      }

      // If paid via transfer requiring proof/verification, create pending receipt linked to this invoice
      if (paidAmount > 0 && activePayMethod?.requires_verification) {
        const cashboxId = activePayMethod.cashbox_id || cashboxes[0]?.id;
        if (cashboxId) {
          await createReceiptVoucherAction({
            organization_id: ORG_ID,
            cashbox_id: cashboxId,
            customer_id: parentCustomer?.id || selectedCustomerId,
            sales_invoice_id: res.invoiceId,
            payment_method_id: activePayMethod.id,
            receipt_date: docDate,
            amount: paidAmount,
            payment_method: activePayMethod.code,
            proof_image_url: proofPath,
            requires_verification: true,
            total_required_snapshot: totalAmount,
            previously_paid_snapshot: 0,
            notes: `تحويل ${activePayMethod.name_ar} لفاتورة رقم ${res.invoiceNumber} (بانتظار مراجعة المحاسب)`,
          });
        }
      }

      alert(
        approveImmediately
          ? `تم إصدار واعتماد الفاتورة ${res.invoiceNumber} وخصم المخزون بنجاح!`
          : `تم حفظ الفاتورة كمسودة (${res.invoiceNumber}).`
      );
      router.push(`/sales/${res.invoiceId}`);
    } catch (error: any) {
      alert(`حدث خطأ: ${error?.message || "تعذر إتمام العملية"}`);
    } finally {
      setIsSubmitting(false);
    }
  };

  const filteredCustomers = availableCustomers.filter((c) => {
    const q = customerSearchTerm.trim().toLowerCase();
    if (!q) return true;
    return (
      c.name.toLowerCase().includes(q) ||
      c.phone.includes(q) ||
      (c.nationalId && c.nationalId.includes(q))
    );
  });

  // Allowed units per product type
  const getAllowedUnitsForProduct = (prod?: ProductOption) => {
    if (!prod) return unitsList;
    if (prod.steelDiameterMm) {
      return unitsList.filter((u) => ["TON", "KG"].includes(u.code));
    }
    if (prod.bagWeightKg) {
      return unitsList.filter((u) => ["BAG", "TON", "KG"].includes(u.code));
    }
    return unitsList;
  };

  return (
    <AppShell
      title={docMode === "RESERVATION" ? "إنشاء إيصال حجز بضاعة (QR)" : "إصدار فاتورة مبيعات جديدة"}
      breadcrumb="المبيعات والحجوزات / مستند جديد"
    >
      <div className="max-w-6xl mx-auto space-y-5">
        {/* Top bar + Mode Switcher */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Link href="/sales" className="flex items-center gap-1.5 text-xs font-bold text-muted hover:text-foreground">
            <ArrowRight className="w-4 h-4" />
            <span>العودة لقائمة المبيعات والفواتير</span>
          </Link>

          <div className="flex bg-surface border border-border rounded-xl p-1 gap-1 shadow-xs">
            <button
              type="button"
              onClick={() => setDocMode("INVOICE")}
              className={`px-4 py-2 rounded-lg text-xs font-extrabold transition-all flex items-center gap-2 ${
                docMode === "INVOICE" ? "bg-brand text-white shadow-xs" : "text-muted hover:text-foreground"
              }`}
            >
              <CheckCircle2 className="w-4 h-4" />
              <span>فاتورة بيع نهائية (تخصم المخزن)</span>
            </button>
            <button
              type="button"
              onClick={() => setDocMode("RESERVATION")}
              className={`px-4 py-2 rounded-lg text-xs font-extrabold transition-all flex items-center gap-2 ${
                docMode === "RESERVATION" ? "bg-nav text-white shadow-xs" : "text-muted hover:text-foreground"
              }`}
            >
              <BookmarkCheck className="w-4 h-4" />
              <span>إيصال حجز بضاعة بـ QR (بدون خصم مخزون)</span>
            </button>
          </div>
        </div>

        {/* Reservation Notice */}
        {docMode === "RESERVATION" && (
          <div className="p-3.5 bg-blue-50 border border-blue-200 rounded-card text-xs text-blue-900 flex items-start gap-2.5">
            <BookmarkCheck className="w-5 h-5 text-blue-600 shrink-0 mt-0.5" />
            <div>
              <strong className="block font-extrabold">نظام الحجز الآمن:</strong>
              الكميات المحجوزة هنا تُسجّل لصالح العميل ويُصدر لها إيصال بـ QR Code، لكنها <strong>لا تُخصم من الرصيد الفعلي في المخزن</strong> إلا عند إصدار فاتورة بيع فعلية بالمحجوز.
            </div>
          </div>
        )}

        {/* Active Customer Reservations Banner */}
        {customerReservations.length > 0 && docMode === "INVOICE" && (
          <div className="p-4 bg-amber-50 border border-amber-200 rounded-card space-y-2">
            <div className="flex items-center justify-between flex-wrap gap-2">
              <div className="flex items-center gap-2 text-xs font-extrabold text-amber-900">
                <Layers className="w-4 h-4 text-amber-600" />
                <span>العميل ده عنده {customerReservations.length} حجز سابق غير مصروف بالكامل! تقدر تسحب منهم مباشرة:</span>
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              {customerReservations.map((res) => (
                <button
                  key={res.id}
                  type="button"
                  onClick={() => handleLoadFromReservation(res)}
                  className="px-3 py-1.5 bg-white border border-amber-300 hover:bg-amber-100 rounded-lg text-xs font-bold text-amber-950 flex items-center gap-2"
                >
                  <span>📦 حجز {res.reservation_number}</span>
                  <span className="text-[11px] text-amber-700">({formatCurrency(Number(res.total_amount))})</span>
                  <span className="text-brand underline">تحويل لبنود الفاتورة ←</span>
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Header Metadata */}
        <div className="bg-surface border border-border rounded-card p-5 shadow-card grid grid-cols-1 md:grid-cols-3 gap-4">
          {/* Customer Hierarchy Search & Pick */}
          <div>
            <label className="block text-[11px] font-bold text-muted mb-1 flex items-center gap-1">
              <User className="w-3.5 h-3.5 text-brand" />
              <span>العميل أو العميل الفرعي (بالاسم / الهاتف / الرقم القومي)</span>
            </label>
            <input
              type="text"
              placeholder="ابحث..."
              value={customerSearchTerm}
              onChange={(e) => setCustomerSearchTerm(e.target.value)}
              className="w-full h-8 px-2.5 mb-1.5 bg-[#f8fafc] border border-border rounded-lg text-xs outline-none focus:border-brand"
            />
            <select
              value={selectedCustomerId}
              onChange={(e) => {
                const cid = e.target.value;
                setSelectedCustomerId(cid);
                const c = availableCustomers.find((x) => x.id === cid);
                if (c) setPrintCustomerMode(c.printPref);
              }}
              className="w-full h-9 px-3 bg-[#f8fafc] border border-border rounded-element text-xs font-bold outline-none focus:border-brand"
            >
              {filteredCustomers.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.parentId ? "↳ [فرعي] " : ""}
                  {c.name} — {c.phone}
                </option>
              ))}
            </select>
            {chosenCustomer?.parentId && parentCustomer && (
              <div className="mt-1.5 p-2 bg-orange-50 border border-orange-200 rounded-lg text-[11px] text-orange-900 space-y-1">
                <div>
                  <strong>الحساب الأب المخصوم منه:</strong> {parentCustomer.name}
                </div>
                <div className="flex items-center gap-2">
                  <span>اسم الفاتورة عند الطباعة:</span>
                  <select
                    value={printCustomerMode}
                    onChange={(e) => setPrintCustomerMode(e.target.value as any)}
                    className="bg-white border border-orange-300 rounded px-1.5 py-0.5 text-[10px] font-bold"
                  >
                    <option value="PARENT_AND_SUB">الرئيسي + المستلم الفرعي</option>
                    <option value="PARENT_ONLY">باسم العميل الرئيسي فقط</option>
                  </select>
                </div>
              </div>
            )}
          </div>

          {/* Warehouse & Direct Dropship */}
          <div>
            <label className="block text-[11px] font-bold text-muted mb-1 flex items-center gap-1">
              <Building className="w-3.5 h-3.5 text-brand" />
              <span>المخزن / الساحة</span>
            </label>
            <select
              value={warehouseId}
              onChange={(e) => setWarehouseId(e.target.value)}
              className="w-full h-9 px-3 bg-[#f8fafc] border border-border rounded-element text-xs font-bold outline-none focus:border-brand"
            >
              {availableWarehouses.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.is_scrap_yard ? "⚠️ [توالف] " : ""}
                  {w.name}
                </option>
              ))}
            </select>

            {docMode === "INVOICE" && (
              <label className="mt-2.5 flex items-center gap-2 text-[11px] font-bold text-gray-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={isDirectDropship}
                  onChange={(e) => setIsDirectDropship(e.target.checked)}
                  className="rounded border-gray-300 text-brand"
                />
                <span>شحن مباشر من المصنع لموقع العميل (بدون خصم المخزن)</span>
              </label>
            )}
          </div>

          {/* Date & Expiry */}
          <div className="space-y-2">
            <div>
              <label className="block text-[11px] font-bold text-muted mb-1 flex items-center gap-1">
                <Calendar className="w-3.5 h-3.5 text-brand" />
                <span>تاريخ {docMode === "RESERVATION" ? "الحجز" : "الفاتورة"}</span>
              </label>
              <input
                type="date"
                value={docDate}
                onChange={(e) => setDocDate(e.target.value)}
                className="w-full h-9 px-3 bg-[#f8fafc] border border-border rounded-element text-xs font-bold outline-none focus:border-brand"
              />
            </div>
            {docMode === "RESERVATION" && (
              <div>
                <label className="block text-[11px] font-bold text-muted mb-1">صالح حتى تاريخ (اختياري)</label>
                <input
                  type="date"
                  value={expiryDate}
                  onChange={(e) => setExpiryDate(e.target.value)}
                  className="w-full h-9 px-3 bg-[#f8fafc] border border-border rounded-element text-xs font-bold outline-none focus:border-brand"
                />
              </div>
            )}
          </div>
        </div>

        {/* Dual-Unit & Scrap Line Items */}
        <div className="bg-surface border border-border rounded-card p-5 shadow-card space-y-4">
          <div className="flex items-center justify-between border-b border-border pb-3">
            <div>
              <h2 className="text-sm font-extrabold text-foreground">
                بنود الأصناف (تسجيل مزدوج: الوزن + الأسياخ للحديد | الشكاير + الكيلو/الطن للأسمنت + التوالف)
              </h2>
            </div>
            <Button type="button" variant="soft" size="sm" onClick={handleAddLine}>
              <PlusCircle className="w-3.5 h-3.5" />
              <span>إضافة صنف</span>
            </Button>
          </div>

          <div className="space-y-3">
            {lines.map((line, index) => {
              const prod = availableProducts.find((p) => p.id === line.productId);
              const allowedUnits = getAllowedUnitsForProduct(prod);
              const lineTotal = Math.max(0, line.enteredQty * line.unitPrice - (line.discount || 0));

              return (
                <div
                  key={line.key}
                  className={`p-3.5 rounded-xl border transition-all space-y-3 ${
                    line.isScrap ? "bg-amber-50/50 border-amber-300" : "bg-[#f8fafc] border-border"
                  }`}
                >
                  <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
                    {/* Product */}
                    <div className="md:col-span-4">
                      <label className="block text-[10px] font-bold text-muted mb-1">
                        #{index + 1} الصنف
                      </label>
                      <select
                        value={line.productId}
                        onChange={(e) => updateLineField(line.key, { productId: e.target.value })}
                        className="w-full h-9 px-2.5 bg-white border border-border rounded-lg text-xs font-bold"
                      >
                        {availableProducts.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name}
                          </option>
                        ))}
                      </select>
                    </div>

                    {/* Unit */}
                    <div className="md:col-span-2">
                      <label className="block text-[10px] font-bold text-muted mb-1">الوحدة</label>
                      <select
                        value={line.enteredUnitId}
                        onChange={(e) => updateLineField(line.key, { enteredUnitId: e.target.value })}
                        className="w-full h-9 px-2 bg-white border border-border rounded-lg text-xs font-bold"
                      >
                        {allowedUnits.map((u) => (
                          <option key={u.id} value={u.id}>
                            {u.name_ar}
                          </option>
                        ))}
                      </select>
                    </div>

                    {/* Qty */}
                    <div className="md:col-span-2">
                      <label className="block text-[10px] font-bold text-muted mb-1">الكمية ({line.enteredUnitCode === "BAG" ? "شيكارة" : line.enteredUnitCode === "TON" ? "طن" : line.enteredUnitCode === "KG" ? "كجم" : "وحدة"})</label>
                      <input
                        type="number"
                        step="0.001"
                        min="0.001"
                        value={line.enteredQty}
                        onChange={(e) => updateLineField(line.key, { enteredQty: Number(e.target.value) })}
                        className="w-full h-9 px-2.5 bg-white border border-border rounded-lg text-xs font-extrabold text-center"
                      />
                    </div>

                    {/* Price */}
                    <div className="md:col-span-2">
                      <label className="block text-[10px] font-bold text-muted mb-1">
                        سعر الوحدة {line.isScrap ? "(سعر التالف)" : ""}
                      </label>
                      <input
                        type="number"
                        step="0.5"
                        min="0"
                        value={line.unitPrice}
                        onChange={(e) =>
                          updateLineField(line.key, {
                            unitPrice: Number(e.target.value),
                            customPriceOverride: true,
                          })
                        }
                        className={`w-full h-9 px-2.5 border rounded-lg text-xs font-extrabold text-center ${
                          line.isScrap ? "bg-amber-50 border-amber-400 text-amber-900" : "bg-white border-border"
                        }`}
                      />
                    </div>

                    {/* Total + Remove */}
                    <div className="md:col-span-2 flex items-center justify-between gap-2">
                      <div>
                        <span className="block text-[10px] text-muted font-bold">الإجمالي</span>
                        <span className="text-sm font-black text-foreground">{formatCurrency(lineTotal)}</span>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleRemoveLine(line.key)}
                        className="p-2 text-rose-600 hover:bg-rose-50 rounded-lg"
                        title="حذف البند"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>

                  {/* Dual-Unit Bar/Weight row + Scrap custom price toggle */}
                  <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 pt-2 border-t border-dashed border-gray-200 items-center text-xs">
                    {prod?.steelDiameterMm ? (
                      <>
                        <div>
                          <label className="block text-[10px] text-gray-500 font-bold mb-0.5 flex items-center gap-1">
                            <Scale className="w-3 h-3 text-brand" />
                            <span>عدد الأسياخ (قطر {prod.steelDiameterMm} مم)</span>
                          </label>
                          <input
                            type="number"
                            min="0"
                            placeholder="مثلاً 110 سيخ"
                            value={line.barsCount}
                            onChange={(e) => updateLineField(line.key, { barsCount: e.target.value })}
                            className="w-full h-8 px-2 bg-white border border-gray-300 rounded-md text-xs font-bold"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] text-gray-500 font-bold mb-0.5">الوزن الفعلي بالكيلو (كجم)</label>
                          <input
                            type="number"
                            step="0.1"
                            min="0"
                            placeholder="تعديل من الميزان"
                            value={line.weightKg}
                            onChange={(e) => updateLineField(line.key, { weightKg: e.target.value })}
                            className="w-full h-8 px-2 bg-white border border-gray-300 rounded-md text-xs font-bold"
                          />
                        </div>
                      </>
                    ) : prod?.bagWeightKg ? (
                      <div>
                        <label className="block text-[10px] text-gray-500 font-bold mb-0.5">الوزن المكافئ بالكيلو (شيكارة {prod.bagWeightKg} كجم)</label>
                        <input
                          type="number"
                          step="1"
                          min="0"
                          placeholder="أو اكتب الوزن بالكيلو"
                          value={line.weightKg || Math.round(line.enteredQty * line.conversionFactor * prod.bagWeightKg)}
                          onChange={(e) => updateLineField(line.key, { weightKg: e.target.value })}
                          className="w-full h-8 px-2 bg-white border border-gray-300 rounded-md text-xs font-bold"
                        />
                      </div>
                    ) : (
                      <div className="text-[11px] text-gray-400">صنف بوحدة قياس مفردة ({prod?.baseUnitName})</div>
                    )}

                    {/* Line Discount */}
                    <div>
                      <label className="block text-[10px] text-gray-500 font-bold mb-0.5">خصم الصنف (ج.م)</label>
                      <input
                        type="number"
                        min="0"
                        value={line.discount}
                        onChange={(e) => updateLineField(line.key, { discount: Number(e.target.value) })}
                        className="w-full h-8 px-2 bg-white border border-gray-300 rounded-md text-xs font-bold"
                      />
                    </div>

                    {/* Scrap Sale Toggle (Req #6) */}
                    <div className="space-y-1">
                      <label className="flex items-center gap-1.5 font-bold text-amber-800 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={line.isScrap}
                          onChange={(e) =>
                            updateLineField(line.key, {
                              isScrap: e.target.checked,
                              customPriceOverride: e.target.checked,
                            })
                          }
                          className="rounded border-amber-400 text-amber-600"
                        />
                        <Wrench className="w-3.5 h-3.5" />
                        <span>بيع كـ توالف بسعر مخصص</span>
                      </label>
                      {line.isScrap && (
                        <input
                          type="text"
                          placeholder="سبب التلف / الملاحظة (كسر، رطوبة...)"
                          value={line.scrapReason}
                          onChange={(e) => updateLineField(line.key, { scrapReason: e.target.value })}
                          className="w-full h-7 px-2 bg-white border border-amber-300 rounded text-[11px]"
                        />
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Totals & Payment / Proof Upload */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="bg-surface border border-border rounded-card p-5 shadow-card space-y-4">
            <h3 className="text-sm font-extrabold text-foreground border-b border-border pb-2 flex items-center gap-2">
              <CreditCard className="w-4 h-4 text-brand" />
              <span>التحصيل وطريقة الدفع (نقدي / صورة تحويل / حساب بنكي)</span>
            </h3>

            <div className="grid grid-cols-3 gap-2">
              {(["CASH", "CREDIT", "SPLIT"] as const).map((pt) => (
                <button
                  key={pt}
                  type="button"
                  onClick={() => setPaymentType(pt)}
                  className={`py-2 px-3 rounded-lg text-xs font-bold border transition-all ${
                    paymentType === pt
                      ? "bg-brand-soft border-brand text-brand-dark"
                      : "bg-[#f8fafc] border-border text-muted hover:text-foreground"
                  }`}
                >
                  {pt === "CASH" ? "نقدي / كلي" : pt === "CREDIT" ? "آجل (على الحساب)" : "دفع جزئي"}
                </button>
              ))}
            </div>

            {paymentType !== "CREDIT" && (
              <div className="space-y-3">
                <div>
                  <label className="block text-[11px] font-bold text-muted mb-1">طريقة الدفع المستلمة (مضافة من الإعدادات)</label>
                  <select
                    value={selectedPayMethodId}
                    onChange={(e) => setSelectedPayMethodId(e.target.value)}
                    className="w-full h-9 px-3 bg-[#f8fafc] border border-border rounded-element text-xs font-bold"
                  >
                    {paymentMethods.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name_ar} {m.requires_proof_image ? "📷 (يتطلب صورة)" : ""}
                      </option>
                    ))}
                  </select>
                  {activePayMethod?.account_details && (
                    <p className="text-[11px] text-blue-700 mt-1">{activePayMethod.account_details}</p>
                  )}
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-muted mb-1">المبلغ المدفوع الآن (ج.م)</label>
                  <input
                    type="number"
                    min="0"
                    max={totalAmount}
                    value={paidAmount}
                    onChange={(e) => setPaidAmount(Number(e.target.value))}
                    className="w-full h-10 px-3 bg-white border border-border rounded-element text-sm font-black"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-muted mb-1 flex items-center gap-1">
                    <Upload className="w-3.5 h-3.5 text-brand" />
                    <span>إرفاق صورة الإيصال / التحويل البنكي / إنستاباي (اختياري أو حسب الطريقة)</span>
                  </label>
                  <input
                    type="file"
                    accept="image/*,application/pdf"
                    onChange={(e) => setProofFile(e.target.files?.[0] || null)}
                    className="w-full text-xs text-gray-600 file:ml-3 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:bg-brand-soft file:text-brand-dark file:font-bold"
                  />
                </div>
              </div>
            )}

            <div>
              <label className="block text-[11px] font-bold text-muted mb-1">ملاحظات على الفاتورة / عنوان التوصيل</label>
              <textarea
                rows={2}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="مثال: تسليم موقع التجمع الخامس - سيارة رقم..."
                className="w-full p-2.5 bg-[#f8fafc] border border-border rounded-element text-xs outline-none focus:border-brand"
              />
            </div>
          </div>

          <div className="bg-surface border border-border rounded-card p-5 shadow-card flex flex-col justify-between space-y-4">
            <div className="space-y-3">
              <div className="flex justify-between text-xs text-muted font-bold">
                <span>إجمالي البنود:</span>
                <span>{formatCurrency(subtotal)}</span>
              </div>

              <div className="flex items-center justify-between text-xs">
                <span className="font-bold text-muted">خصم إضافي على الفاتورة:</span>
                <input
                  type="number"
                  min="0"
                  value={invoiceDiscount}
                  onChange={(e) => setInvoiceDiscount(Number(e.target.value))}
                  className="w-28 h-8 px-2 text-center border border-border rounded-lg font-bold"
                />
              </div>

              <div className="flex items-center justify-between text-xs">
                <span className="font-bold text-muted flex items-center gap-1">
                  <Truck className="w-3.5 h-3.5" />
                  <span>النولون / المشال المحمّل:</span>
                </span>
                <input
                  type="number"
                  min="0"
                  value={freightCharge}
                  onChange={(e) => setFreightCharge(Number(e.target.value))}
                  className="w-28 h-8 px-2 text-center border border-border rounded-lg font-bold"
                />
              </div>

              <div className="pt-3 border-t border-border flex justify-between items-center">
                <span className="text-base font-extrabold">الإجمالي المستحق:</span>
                <span className="text-2xl font-black text-brand">{formatCurrency(totalAmount)}</span>
              </div>

              <div className="p-3 bg-gray-50 rounded-xl border border-gray-200 flex justify-between text-xs font-bold">
                <span>المدفوع الآن: {formatCurrency(paidAmount)}</span>
                <span className={remainingBalance > 0 ? "text-rose-600" : "text-emerald-600"}>
                  المتبقي: {formatCurrency(remainingBalance)}
                </span>
              </div>
            </div>

            <div className="flex flex-wrap gap-2 pt-2">
              {docMode === "RESERVATION" ? (
                <Button
                  type="button"
                  variant="dark"
                  className="w-full h-11 text-sm"
                  disabled={isSubmitting || uploadingProof}
                  onClick={() => handleSubmit(false)}
                >
                  <BookmarkCheck className="w-4 h-4" />
                  <span>{isSubmitting ? "جاري التسجيل..." : "إصدار إيصال حجز بالباركود (QR)"}</span>
                </Button>
              ) : (
                <>
                  <Button
                    type="button"
                    variant="secondary"
                    className="flex-1 h-11"
                    disabled={isSubmitting || uploadingProof}
                    onClick={() => handleSubmit(false)}
                  >
                    <Save className="w-4 h-4" />
                    <span>حفظ كمسودة</span>
                  </Button>
                  <Button
                    type="button"
                    variant="default"
                    className="flex-[2] h-11 text-sm"
                    disabled={isSubmitting || uploadingProof}
                    onClick={() => handleSubmit(true)}
                  >
                    <CheckCircle2 className="w-4 h-4" />
                    <span>{isSubmitting ? "جاري الاعتماد..." : "اعتماد الفاتورة وصرف المخزن الآن"}</span>
                  </Button>
                </>
              )}
            </div>
          </div>
        </div>
      </div>
    </AppShell>
  );
}
