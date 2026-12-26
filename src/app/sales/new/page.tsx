"use client";

import React, { useEffect, useRef, useState } from "react";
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
  Camera,
  Loader2,
} from "lucide-react";
import { AppShell } from "@/components/layout/app-shell";
import { Button } from "@/components/ui/button";
import { NumericInput } from "@/components/ui/numeric-input";
import { ProductCombobox, type ComboboxProductItem } from "@/components/ui/product-combobox";
import { SuccessToast } from "@/components/ui/success-toast";
import { formatCurrency, formatUnitLabel, roundMoney } from "@/lib/utils";
import { ARABIC_PLURALS, formatArabicCount, formatEmployeeDisplayName } from "@/lib/arabic";
import { isProductionRuntime, isTestEntityName, isTestProductRecord } from "@/lib/product-guards";
import { formatValidPhoneForDisplay } from "@/lib/validation";
import {
  createSalesInvoiceDraft,
  approveSalesInvoice,
  createReservationAction,
} from "@/server/actions/sales";
import { createReceiptVoucherAction } from "@/server/actions/finance";
import { createClient } from "@/lib/supabase/client";
import { useRealtimeRefresh } from "@/lib/supabase/realtime";
import { BarcodeScanner } from "@/components/ui/barcode-scanner";
import { calculateVatAmount, resolveEffectiveVatRate, resolveLineVatRate, type VatRateEntry } from "@/lib/sales-tax";
import { quantityFitsUnitPrecision } from "@/lib/sales-quantity";
import { hasSalesLineForTotals, isSalesFormComplete } from "@/lib/sales-form";
import { kgToTons, resolveEffectiveBagWeightKg, tonsToKg, formatWeightKg, formatWeightTons } from "@/lib/weight-conversion";

interface ProductSizeOption {
  id: string;
  product_id: string;
  size_label: string;
  diameter_mm: number | null;
  bag_weight_kg: number | null;
  stock_qty: number;
}

interface UnitOption {
  id: string;
  code: string;
  name_ar: string;
  decimal_places: number;
}

interface ProductOption {
  id: string;
  code: string;
  name: string;
  barcode: string | null;
  baseUnitId: string;
  baseUnitCode: string;
  baseUnitName: string;
  defaultPrice: number;
  wholesalePrice: number;
  vipPrice: number;
  vatExempt: boolean;
  vatRateOverride: number | null;
  steelDiameterMm: number | null;
  nominalWeightPerM: number | null;
  bagWeightKg: number | null;
  brandBagWeightKg: number | null;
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
  productSizeId: string;
  sizeLabel: string;
  enteredQty: number;
  enteredUnitId: string;
  enteredUnitCode: string;
  conversionFactor: number;
  barsCount: string;
  weightTons: string;
  weightKg: string;
  lineNotes: string;
  unitPrice: number;
  discount: number;
  isScrap: boolean;
  scrapReason: string;
  customPriceOverride: boolean;
  sourceReservationLineId?: string | null;
}

export default function NewSalesInvoicePage() {
  const router = useRouter();
  const submissionRef = useRef(false);
  const [approvalIdempotencyKey] = useState(() => globalThis.crypto.randomUUID());
  const [organizationId, setOrganizationId] = useState("");
  const [currentBranchId, setCurrentBranchId] = useState("");
  const [docMode, setDocMode] = useState<"INVOICE" | "RESERVATION">("INVOICE");
  const [availableProducts, setAvailableProducts] = useState<ProductOption[]>([]);
  const [companyVatRates, setCompanyVatRates] = useState<VatRateEntry[]>([{ rate: 14, effective_from: "1900-01-01" }]);
  const [availableCustomers, setAvailableCustomers] = useState<CustomerOption[]>([]);
  const [availableWarehouses, setAvailableWarehouses] = useState<{ id: string; name: string; is_scrap_yard: boolean }[]>([]);
  const [unitsList, setUnitsList] = useState<UnitOption[]>([]);
  const [paymentMethods, setPaymentMethods] = useState<PaymentMethodOption[]>([]);
  const [cashboxes, setCashboxes] = useState<{ id: string; name_ar: string; type: string }[]>([]);
  const [customerReservations, setCustomerReservations] = useState<any[]>([]);
  const [productSizes, setProductSizes] = useState<ProductSizeOption[]>([]);
  const [staffList, setStaffList] = useState<Array<{ id: string; full_name: string; role_code: string; job_title?: string | null }>>([]);
  const [adminDisplayName, setAdminDisplayName] = useState<string>("");
  const [contractorsList, setContractorsList] = useState<Array<{ id: string; name_ar: string; commission_type: "FIXED" | "PERCENT"; commission_value: number }>>([]);
  const [sizeBalanceByWh, setSizeBalanceByWh] = useState<Record<string, number>>({});
  const [toastMessage, setToastMessage] = useState<{ text: string; tone: "success" | "error" } | null>(null);
  const [missingFieldKeys, setMissingFieldKeys] = useState<Record<string, boolean>>({});
  const [deliveredById, setDeliveredById] = useState("");
  const [loadedById, setLoadedById] = useState("");
  const [carriedById, setCarriedById] = useState("");
  const [contractorId, setContractorId] = useState("");
  const [contractorCommissionOverride, setContractorCommissionOverride] = useState("");

  const [warehouseId, setWarehouseId] = useState("");
  const [selectedCustomerId, setSelectedCustomerId] = useState("");
  const [customerSearchTerm, setCustomerSearchTerm] = useState("");
  const [barcodeScanLine, setBarcodeScanLine] = useState<string | null>(null);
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
  const [submitMode, setSubmitMode] = useState<"DRAFT" | "APPROVE" | "RESERVATION" | null>(null);
  const [formError, setFormError] = useState("");
  const [formSuccess, setFormSuccess] = useState("");
  const [lastInvoice, setLastInvoice] = useState<{ id: string; number: string } | null>(null);

  const [lines, setLines] = useState<FormLineItem[]>([]);
  const [availableStockByProduct, setAvailableStockByProduct] = useState<Record<string, number>>({});
  const [realtimeVersion, setRealtimeVersion] = useState(0);

  const getQuantityPrecisionError = (line: FormLineItem) => {
    const unit = unitsList.find((candidate) => candidate.id === line.enteredUnitId);
    if (!unit || quantityFitsUnitPrecision(line.enteredQty, unit.decimal_places)) return "";
    return "الكمية يجب أن تكون عدداً صحيحاً لهذه الوحدة.";
  };

  useRealtimeRefresh(
    ["warehouses", "customers", "products", "units", "payment_methods", "cashboxes", "stock_balances", "reservations", "reservation_lines"],
    async () => setRealtimeVersion((version) => version + 1),
    () => !isSubmitting && !uploadingProof
  );

  useEffect(() => {
    const supabase = createClient();

    const loadOptions = async () => {
      const {
        data: { user },
      } = await supabase.auth.getUser();

      const [
        { data: profile },
        { data: fallbackBranches },
        { data: warehouses },
        { data: customers },
        { data: products },
        { data: units },
        { data: methods },
        { data: boxes },
        { data: orgData },
        { data: stockBalances },
        { data: activeReservations },
        { data: sizesData },
        { data: sizeMovsData },
        { data: staffData },
        { data: contractorsData },
      ] = await Promise.all([
        user
          ? supabase.from("profiles").select("organization_id,branch_id").eq("id", user.id).maybeSingle()
          : Promise.resolve({ data: null }),
        supabase.from("branches").select("id,organization_id").eq("is_active", true).order("name_ar").limit(1),
        supabase.from("warehouses").select("id,name_ar,is_scrap_yard").eq("is_active", true).order("name_ar"),
        supabase
          .from("customers")
          .select("id,name_ar,phone,national_id,parent_customer_id,credit_limit,current_balance,sub_credit_limit,invoice_print_preference,customer_tier")
          .eq("is_active", true)
          .order("name_ar"),
        supabase
          .from("products")
          .select("id,code,barcode,name_ar,base_unit_id,current_sale_price,wholesale_price,vip_price,steel_diameter_mm,nominal_weight_per_m,bag_weight_kg,vat_exempt,vat_rate_override,brand:brands(default_bag_weight_kg)")
          .eq("is_active", true)
          .order("name_ar"),
        supabase.from("units").select("id,code,name_ar,decimal_places").order("name_ar"),
        supabase.from("payment_methods").select("*").eq("is_active", true).order("sort_order"),
        supabase.from("cashboxes").select("id,name_ar,type").eq("is_active", true),
        supabase.from("organizations").select("settings").limit(1).maybeSingle(),
        supabase.from("stock_balances").select("warehouse_id,product_id,balance"),
        supabase
          .from("reservations")
          .select("warehouse_id,status,reservation_lines(product_id,base_quantity,fulfilled_base_qty)")
          .in("status", ["RESERVED", "PARTIAL_DELIVERY"]),
        supabase.from("product_sizes").select("id,product_id,size_label,diameter_mm,bag_weight_kg,stock_qty").eq("is_active", true).order("sort_order"),
        supabase.from("stock_movements").select("warehouse_id,product_size_id,quantity").not("product_size_id", "is", null),
        supabase.from("profiles").select("id,full_name,role_code,job_title").eq("is_active", true).order("full_name"),
        supabase.from("contractors").select("id,name_ar,commission_type,commission_value").eq("is_active", true).order("name_ar"),
      ]);
      const hideTestInProd = isProductionRuntime();
      const filteredSizes = (sizesData || []).filter((s: any) => !hideTestInProd || !isTestEntityName(s.size_label));
      setProductSizes(filteredSizes as ProductSizeOption[]);
      const szBalMap: Record<string, number> = {};
      (sizeMovsData || []).forEach((m: any) => {
        if (!m.product_size_id || !m.warehouse_id) return;
        const k = `${m.warehouse_id}::${m.product_size_id}`;
        szBalMap[k] = Number(((szBalMap[k] || 0) + Number(m.quantity || 0)).toFixed(3));
      });
      setSizeBalanceByWh(szBalMap);
      setStaffList((staffData || []) as any[]);
      setAdminDisplayName(String((orgData?.settings as any)?.system_admin_name || ""));
      setContractorsList(((contractorsData || []) as any[]).filter((c) => !hideTestInProd || !isTestEntityName(c.name_ar)));

      const resolvedOrgId = profile?.organization_id || fallbackBranches?.[0]?.organization_id || "";
      const resolvedBranchId = profile?.branch_id || fallbackBranches?.[0]?.id || "";
      setOrganizationId(resolvedOrgId);
      setCurrentBranchId(resolvedBranchId);
      const uList = (units || []) as UnitOption[];
      setUnitsList(uList);
      const unitMap = new Map(uList.map((u) => [u.id, u]));

      const productOptions: ProductOption[] = (products || [])
        .filter((p: any) => !hideTestInProd || !isTestProductRecord({ name_ar: p.name_ar, code: p.code, barcode: p.barcode }))
        .map((p: any) => {
          const u = unitMap.get(p.base_unit_id);
          return {
            id: p.id,
            code: p.code,
            barcode: p.barcode || null,
            name: p.name_ar,
            baseUnitId: p.base_unit_id,
            baseUnitCode: u?.code || "UNIT",
            baseUnitName: u?.name_ar || "",
            defaultPrice: Number(p.current_sale_price || 0),
            wholesalePrice: Number(p.wholesale_price || p.current_sale_price || 0),
            vipPrice: Number(p.vip_price || p.current_sale_price || 0),
            vatExempt: Boolean(p.vat_exempt),
            vatRateOverride: p.vat_rate_override == null ? null : Number(p.vat_rate_override),
            steelDiameterMm: p.steel_diameter_mm ? Number(p.steel_diameter_mm) : null,
            nominalWeightPerM: p.nominal_weight_per_m ? Number(p.nominal_weight_per_m) : null,
            bagWeightKg: p.bag_weight_kg ? Number(p.bag_weight_kg) : null,
            brandBagWeightKg: p.brand?.default_bag_weight_kg ? Number(p.brand.default_bag_weight_kg) : null,
          };
        });

      const custOptions: CustomerOption[] = (customers || [])
        .filter((c: any) => !hideTestInProd || !isTestEntityName(c.name_ar))
        .map((c: any) => ({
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
      const savedVatRates = Array.isArray(orgData?.settings?.vat_rates)
        ? orgData.settings.vat_rates.filter((entry: any) => typeof entry?.effective_from === "string" && Number.isFinite(Number(entry.rate)))
        : [];
      setCompanyVatRates(savedVatRates.length > 0
        ? savedVatRates.map((entry: any) => ({ rate: Number(entry.rate), effective_from: entry.effective_from }))
        : [{ rate: 14, effective_from: "1900-01-01" }]);
      setPaymentMethods((methods || []) as PaymentMethodOption[]);
      setCashboxes(boxes || []);

      const physicalStock = new Map<string, number>();
      (stockBalances || []).forEach((balance: any) => {
        const key = `${balance.warehouse_id}::${balance.product_id}`;
        physicalStock.set(key, (physicalStock.get(key) || 0) + Number(balance.balance || 0));
      });
      const reservedStock = new Map<string, number>();
      (activeReservations || []).forEach((reservation: any) => {
        (reservation.reservation_lines || []).forEach((line: any) => {
          const key = `${reservation.warehouse_id}::${line.product_id}`;
          const remaining = Math.max(0, Number(line.base_quantity || 0) - Number(line.fulfilled_base_qty || 0));
          reservedStock.set(key, (reservedStock.get(key) || 0) + remaining);
        });
      });
      const stockByKey = new Map<string, number>();
      new Set([...physicalStock.keys(), ...reservedStock.keys()]).forEach((key) => {
        stockByKey.set(key, Number(((physicalStock.get(key) || 0) - (reservedStock.get(key) || 0)).toFixed(3)));
      });
      setAvailableStockByProduct(Object.fromEntries(stockByKey));

      setWarehouseId((current) =>
        current && warehouses?.some((warehouse) => warehouse.id === current) ? current : ""
      );
      setSelectedCustomerId((current) =>
        current && custOptions.some((customer) => customer.id === current) ? current : ""
      );
      setSelectedPayMethodId((current) =>
        current && methods?.some((method) => method.id === current) ? current : ""
      );
    };

    void loadOptions();
  }, [realtimeVersion]);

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
    return roundMoney(tierPrice * factor);
  };

  const handleLoadFromReservation = (res: any) => {
    setDocMode("INVOICE");
    setSourceReservationId(res.id);
    if (res.warehouse_id) setWarehouseId(res.warehouse_id);

    const pendingLines = (res.reservation_lines || []).filter(
      (rl: any) => Number(rl.base_quantity) > Number(rl.fulfilled_base_qty || 0)
    );
    if (pendingLines.length === 0) {
      setFormError("تم صرف كامل كميات هذا الحجز مسبقاً.");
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
          productSizeId: rl.product_size_id || "",
          sizeLabel: rl.size_label_snap || "",
          enteredQty: enteredRem,
          enteredUnitId: rl.entered_unit_id,
          enteredUnitCode: unitObj?.code || "TON",
          conversionFactor: factor,
          barsCount: rl.bars_count ? String(rl.bars_count) : "",
          weightTons: rl.weight_kg ? formatWeightTons(kgToTons(Number(rl.weight_kg))) : "",
          weightKg: rl.weight_kg ? formatWeightKg(Number(rl.weight_kg)) : "",
          lineNotes: rl.line_notes || "",
          unitPrice: roundMoney(rl.unit_price_snap),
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

  const addProductToInvoice = (product: ProductOption) => {
    setFormError("");
    setMissingFieldKeys((prev) => ({ ...prev, lines: false }));
    const emptyLine = lines.find((l) => !l.productId);
    const targetKey = emptyLine ? emptyLine.key : `line-${Date.now()}-${Math.random()}`;
    const initialUnitCode = product.baseUnitCode;
    const initialPrice = computePriceForUnit(product, initialUnitCode);
    const effBagWeightKg = resolveEffectiveBagWeightKg({
      productBagWeightKg: product.bagWeightKg,
      brandDefaultBagWeightKg: product.brandBagWeightKg,
    });
    const initKg = initialUnitCode === "TON" ? 1000 : initialUnitCode === "KG" ? 1 : initialUnitCode === "BAG" && effBagWeightKg ? effBagWeightKg : 0;
    const initTons = initKg > 0 ? kgToTons(initKg) : 0;
    const nextLine: FormLineItem = {
      key: targetKey,
      productId: product.id,
      productSizeId: "",
      sizeLabel: "",
      enteredQty: 1,
      enteredUnitId: product.baseUnitId,
      enteredUnitCode: initialUnitCode,
      conversionFactor: 1,
      barsCount: "",
      weightTons: initTons > 0 ? formatWeightTons(initTons) : "",
      weightKg: initKg > 0 ? formatWeightKg(initKg) : "",
      lineNotes: "",
      unitPrice: initialPrice,
      discount: 0,
      isScrap: false,
      scrapReason: "",
      customPriceOverride: false,
    };
    setLines((prev) =>
      emptyLine
        ? prev.map((l) => (l.key === targetKey ? nextLine : l))
        : [...prev, nextLine]
    );
  };

  const handleAddLine = () => {
    setLines((prev) => [
      ...prev,
      {
        key: `line-${Date.now()}-${Math.random()}`,
        productId: "",
        productSizeId: "",
        sizeLabel: "",
        enteredQty: 0,
        enteredUnitId: "",
        enteredUnitCode: "",
        conversionFactor: 1,
        barsCount: "",
        weightTons: "",
        weightKg: "",
        lineNotes: "",
        unitPrice: 0,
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

        const sizesForProd = productSizes.filter((s) => s.product_id === prod.id);

        if (patch.productId) {
          // Never silently pre-select a size; user explicitly chooses a real size or "بدون مقاس".
          next.productSizeId = "";
          next.sizeLabel = "";
          next.enteredUnitId = prod.baseUnitId;
          next.enteredUnitCode = prod.baseUnitCode;
          next.conversionFactor = 1;
          next.barsCount = "";
          next.weightTons = "";
          next.weightKg = "";
          if (!next.customPriceOverride) {
            next.unitPrice = computePriceForUnit(prod, prod.baseUnitCode);
          }
        }

        if (patch.productSizeId !== undefined && !patch.productId) {
          const chosenSz = sizesForProd.find((s) => s.id === patch.productSizeId);
          next.sizeLabel = chosenSz?.size_label || "";
        }

        const chosenSz = sizesForProd.find((s) => s.id === next.productSizeId);
        const effBagWeightKg = resolveEffectiveBagWeightKg({
          sizeBagWeightKg: chosenSz?.bag_weight_kg,
          productBagWeightKg: prod.bagWeightKg,
          brandDefaultBagWeightKg: prod.brandBagWeightKg,
        });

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

        // Bidirectional tons <-> kg sync when quantity changes directly (rounded cleanly to prevent float noise)
        if (patch.enteredQty !== undefined && patch.weightKg === undefined && patch.weightTons === undefined) {
          const q = Number(patch.enteredQty || 0);
          if (q > 0) {
            if (next.enteredUnitCode === "TON") {
              next.weightTons = formatWeightTons(q);
              next.weightKg = formatWeightKg(tonsToKg(q));
            } else if (next.enteredUnitCode === "KG") {
              next.weightKg = formatWeightKg(q);
              next.weightTons = formatWeightTons(kgToTons(q));
            } else if (next.enteredUnitCode === "BAG" && effBagWeightKg) {
              const totalKg = Number((q * effBagWeightKg).toFixed(3));
              next.weightKg = formatWeightKg(totalKg);
              next.weightTons = formatWeightTons(kgToTons(totalKg));
            }
          } else {
            next.weightKg = "";
            next.weightTons = "";
          }
        }

        const activeDiameterMm = chosenSz?.diameter_mm || prod.steelDiameterMm;
        if (patch.barsCount !== undefined && activeDiameterMm) {
          const bars = parseInt(patch.barsCount || "0", 10);
          if (bars > 0) {
            const weightPerBarKg = prod.nominalWeightPerM
              ? prod.nominalWeightPerM * 12
              : 0.006165 * activeDiameterMm * activeDiameterMm * 12;
            const totalKg = Number((bars * weightPerBarKg).toFixed(3));
            next.weightKg = formatWeightKg(totalKg);
            next.weightTons = formatWeightTons(kgToTons(totalKg));
            if (next.enteredUnitCode === "TON") {
              next.enteredQty = kgToTons(totalKg);
            } else if (next.enteredUnitCode === "KG") {
              next.enteredQty = totalKg;
            }
          }
        }

        if (patch.weightTons !== undefined) {
          const wTons = parseFloat(patch.weightTons || "0");
          if (wTons > 0) {
            const totalKg = tonsToKg(wTons);
            next.weightKg = formatWeightKg(totalKg);
            if (next.enteredUnitCode === "TON") next.enteredQty = Number(wTons.toFixed(3));
            else if (next.enteredUnitCode === "KG") next.enteredQty = totalKg;
            else if (next.enteredUnitCode === "BAG" && effBagWeightKg) {
              next.enteredQty = Number((totalKg / effBagWeightKg).toFixed(2));
            }
          } else {
            next.weightKg = "";
          }
        }

        if (patch.weightKg !== undefined) {
          const wKg = parseFloat(patch.weightKg || "0");
          if (wKg > 0) {
            const totalTons = kgToTons(wKg);
            next.weightTons = formatWeightTons(totalTons);
            if (next.enteredUnitCode === "TON") next.enteredQty = totalTons;
            else if (next.enteredUnitCode === "KG") next.enteredQty = wKg;
            else if (next.enteredUnitCode === "BAG" && effBagWeightKg) {
              next.enteredQty = Number((wKg / effBagWeightKg).toFixed(2));
            }
          } else {
            next.weightTons = "";
          }
        }

        return next;
      })
    );
  };

  const getAvailableStock = (line: FormLineItem) => {
    if (isDirectDropship) return Number.MAX_SAFE_INTEGER;
    if (!warehouseId || !line.productId) return 0;
    return availableStockByProduct[`${warehouseId}::${line.productId}`] ?? 0;
  };

  const getStockWarning = (line: FormLineItem) => {
    if (!line.productId || !warehouseId || !Number.isFinite(line.enteredQty) || line.enteredQty <= 0) return "";
    const availableStock = getAvailableStock(line);
    if (availableStock === Number.MAX_SAFE_INTEGER) return "";
    const requiredBaseQuantity = line.enteredQty * (line.conversionFactor || 1);
    if (requiredBaseQuantity <= availableStock) return "";
    const enteredUnitAvailable = availableStock / (line.conversionFactor || 1);
    return `المتاح في المخزن المختار ${enteredUnitAvailable.toFixed(3)} ${formatUnitLabel(line.enteredUnitCode)}. الكمية المطلوبة تتجاوز الرصيد.`;
  };

  const quantityPrecisionValid = lines.every((line) => !getQuantityPrecisionError(line));
  const salesFormComplete = isSalesFormComplete({
    customerId: selectedCustomerId,
    warehouseId,
    paymentType,
    paymentMethodId: selectedPayMethodId,
    lines: lines.map((line) => ({
      productId: line.productId,
      quantity: line.enteredQty,
      unitPrice: line.unitPrice,
      availableQuantity: getAvailableStock(line),
    })),
    quantityPrecisionValid,
  });

  const subtotal = roundMoney(lines.reduce(
    (sum, l) => sum + Math.max(0, roundMoney(l.enteredQty * l.unitPrice - (l.discount || 0))),
    0
  ));
  const hasRealLineForTotals = hasSalesLineForTotals(lines.map((line) => ({
    productId: line.productId,
    quantity: line.enteredQty,
  })));
  const taxableAmount = Math.max(0, roundMoney(subtotal - invoiceDiscount));
  const companyVatRate = resolveEffectiveVatRate({ vat_rates: companyVatRates }, docDate);
  const invoiceDiscountForTax = Math.min(Math.max(0, invoiceDiscount), Math.max(0, subtotal));
  const vatAmount = docMode === "INVOICE"
    ? roundMoney(lines.reduce((sum, line) => {
      const lineAmount = Math.max(0, roundMoney(line.enteredQty * line.unitPrice - (line.discount || 0)));
      const discountShare = subtotal > 0 ? invoiceDiscountForTax * lineAmount / subtotal : 0;
      const product = availableProducts.find((item) => item.id === line.productId);
      const vatRate = resolveLineVatRate({
        vat_exempt: product?.vatExempt,
        vat_rate_override: product?.vatRateOverride,
      }, companyVatRate);
      return sum + calculateVatAmount(Math.max(0, lineAmount - discountShare), vatRate);
    }, 0))
    : 0;
  const totalAmount = Math.max(0, roundMoney(taxableAmount + freightCharge + vatAmount));
  const cappedPaidAmount = roundMoney(Math.min(Math.max(0, paidAmount), totalAmount));
  const remainingBalance = Math.max(0, roundMoney(totalAmount - cappedPaidAmount));

  useEffect(() => {
    if (docMode === "INVOICE") {
      if (paymentType === "CASH") setPaidAmount(roundMoney(totalAmount));
      else if (paymentType === "CREDIT") setPaidAmount(0);
    } else if (paymentType === "CREDIT") {
      setPaidAmount(0);
    }
  }, [docMode, paymentType, totalAmount]);

  useEffect(() => {
    setPaidAmount((current) => roundMoney(Math.min(Math.max(0, current), totalAmount)));
  }, [totalAmount]);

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

  const rejectSubmission = (message: string, focusId?: string, missingKey?: string) => {
    submissionRef.current = false;
    setIsSubmitting(false);
    setSubmitMode(null);
    setFormError(message);
    setToastMessage({ text: message, tone: "error" });
    if (missingKey) setMissingFieldKeys((prev) => ({ ...prev, [missingKey]: true }));
    if (focusId && typeof document !== "undefined") {
      window.setTimeout(() => {
        const el = document.getElementById(focusId);
        el?.scrollIntoView({ behavior: "smooth", block: "center" });
        el?.focus();
      }, 20);
    }
  };

  const incompleteReasons: string[] = [];
  if (!selectedCustomerId) incompleteReasons.push("اختر العميل أولاً");
  if (!warehouseId) incompleteReasons.push("اختر المخزن أولاً");
  if (lines.length === 0) incompleteReasons.push("أضف صنفاً واحداً على الأقل");
  else {
    if (lines.some((l) => !l.productId)) incompleteReasons.push("حدد الصنف لكل بند");
    if (lines.some((l) => !Number.isFinite(l.enteredQty) || l.enteredQty <= 0)) incompleteReasons.push("أدخل الكمية أكبر من صفر");
    if (!quantityPrecisionValid) incompleteReasons.push("صحح الكسور العشرية للكمية");
    if (lines.some((l) => Boolean(getStockWarning(l)))) incompleteReasons.push("الكمية تتجاوز الرصيد المتاح بالمخزن");
  }
  if (paymentType !== "CREDIT" && !selectedPayMethodId) incompleteReasons.push("اختر طريقة الدفع المستلمة");

  const handleSubmit = async (approveImmediately: boolean) => {
    if (submissionRef.current) return;

    submissionRef.current = true;
    setIsSubmitting(true);
    setSubmitMode(docMode === "RESERVATION" ? "RESERVATION" : approveImmediately ? "APPROVE" : "DRAFT");
    setFormError("");
    setFormSuccess("");
    setToastMessage(null);
    setMissingFieldKeys({});
    setLastInvoice(null);
    if (!selectedCustomerId) {
      rejectSubmission("اختر العميل أولاً قبل حفظ الفاتورة.", "sales-customer-select", "customer");
      return;
    }
    if (!warehouseId) {
      rejectSubmission("اختر المخزن أولاً قبل حفظ الفاتورة.", "sales-warehouse-select", "warehouse");
      return;
    }
    if (lines.length === 0) {
      rejectSubmission("أضف صنفاً واحداً على الأقل قبل حفظ الفاتورة.", "sales-quick-product-search", "lines");
      return;
    }
    const missingProductLine = lines.find((line) => !line.productId);
    if (missingProductLine) {
      rejectSubmission("اختر الصنف لكل بند قبل الحفظ.", `sales-line-product-${missingProductLine.key}`, "lines");
      return;
    }
    const invalidLine = lines.find((line) => !Number.isFinite(line.enteredQty) || line.enteredQty <= 0);
    if (invalidLine) {
      rejectSubmission("أدخل الكمية أكبر من الصفر لكل بند في الفاتورة.", `sales-line-qty-${invalidLine.key}`, "lines");
      return;
    }
    const invalidPrecisionLine = lines.find((line) => {
      const unit = unitsList.find((candidate) => candidate.id === line.enteredUnitId);
      return unit && !quantityFitsUnitPrecision(line.enteredQty, unit.decimal_places);
    });
    if (invalidPrecisionLine) {
      rejectSubmission("الكمية يجب أن تكون عدداً صحيحاً لهذه الوحدة.", `sales-line-qty-${invalidPrecisionLine.key}`, "lines");
      return;
    }
    const stockExceededLine = lines.find((line) => Boolean(getStockWarning(line)));
    if (stockExceededLine) {
      rejectSubmission(getStockWarning(stockExceededLine), `sales-line-qty-${stockExceededLine.key}`, "lines");
      return;
    }

    const creditCustomer = parentCustomer || chosenCustomer;
    if (creditCustomer && remainingBalance > 0) {
      const availableCredit = Math.max(0, creditCustomer.creditLimit - creditCustomer.currentBalance);
      if (creditCustomer.creditLimit > 0 && remainingBalance > availableCredit) {
        rejectSubmission(`رصيد العميل سيتجاوز حد الائتمان. الرصيد المتاح: ${formatCurrency(availableCredit)} والمطلوب آجلاً: ${formatCurrency(remainingBalance)}.`);
        return;
      }
      const subCreditLimit = Number(chosenCustomer?.subCreditLimit || 0);
      if (subCreditLimit > 0 && remainingBalance > subCreditLimit) {
        rejectSubmission(`المبلغ الآجل يتجاوز الحد المسموح للعميل الفرعي (${formatCurrency(subCreditLimit)}).`);
        return;
      }
    }
    if (paymentType !== "CREDIT" && cappedPaidAmount > 0 && !selectedPayMethodId) {
      rejectSubmission("يرجى اختيار «طريقة الدفع المستلمة» قبل حفظ أو اعتماد الفاتورة.");
      const el = document.getElementById("sales-payment-method-select");
      el?.scrollIntoView({ behavior: "smooth", block: "center" });
      el?.focus();
      return;
    }
    if (activePayMethod?.requires_proof_image && paidAmount > 0 && !proofFile) {
      if (!confirm("طريقة الدفع المختارة يُفضّل معها إرفاق صورة إيصال/تحويل. هل تريد المتابعة بدون صورة؟")) {
        rejectSubmission("تم إلغاء الاعتماد لأن صورة إثبات التحويل لم تُرفق.");
        return;
      }
    }

    try {
      if (docMode === "INVOICE") {
        const initialBusyText = approveImmediately
          ? "جارٍ إنشاء الفاتورة واعتمادها وصرف المخزون…"
          : "جارٍ حفظ مسودة الفاتورة…";
        setToastMessage({ text: initialBusyText, tone: "success" });
        setFormSuccess(initialBusyText);
      } else {
        setToastMessage({ text: "جارٍ تسجيل إيصال الحجز…", tone: "success" });
      }
      const proofPath = await uploadProofImageIfPresent();

      const payloadLines = lines.map((l) => ({
        product_id: l.productId,
        product_size_id: l.productSizeId || null,
        size_label_snap: l.sizeLabel || null,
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
        line_notes: l.lineNotes || null,
        custom_price_override: l.customPriceOverride,
        source_reservation_line_id: l.sourceReservationLineId || null,
      }));

      if (docMode === "RESERVATION") {
        const res = await createReservationAction({
          organization_id: organizationId || undefined,
          branch_id: currentBranchId || undefined,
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
        if (!res.success || !res.reservation) {
          setFormError(res.message || "تعذر تسجيل الحجز.");
          return;
        }

        // Issue separate payment receipt if deposit paid
        if (cappedPaidAmount > 0 && res.reservation) {
          const cashboxId = activePayMethod?.cashbox_id || cashboxes[0]?.id;
          if (cashboxId) {
            const recRes = await createReceiptVoucherAction({
              organization_id: organizationId || undefined,
              cashbox_id: cashboxId,
              customer_id: parentCustomer?.id || selectedCustomerId,
              reservation_id: res.reservation.id,
              payment_method_id: activePayMethod?.id || null,
              receipt_date: docDate,
              amount: cappedPaidAmount,
              payment_method: activePayMethod?.code || "CASH",
              proof_image_url: proofPath,
              requires_verification: Boolean(activePayMethod?.requires_verification),
              total_required_snapshot: totalAmount,
              previously_paid_snapshot: 0,
              notes: `عربون/دفعة حجز رقم ${res.reservation.reservation_number}`,
            });
            if (!recRes.success) {
              setFormError(`تم تسجيل الحجز ${res.reservation.reservation_number}، لكن تعذر تسجيل سند العربون: ${recRes.message}`);
              return;
            }
          }
        }

        setFormSuccess(`تم تسجيل الحجز رقم ${res.reservation.reservation_number} بنجاح (لم يُخصم من المخزون الفعلي لحين التحويل لفاتورة بيع).`);
        return;
      }

      // INVOICE MODE
      const res = await createSalesInvoiceDraft({
        organization_id: organizationId || undefined,
        branch_id: currentBranchId || undefined,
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
        paid_amount: activePayMethod?.requires_verification ? 0 : cappedPaidAmount,
        freight_charge: freightCharge,
        delivered_by_id: deliveredById || null,
        loaded_by_id: loadedById || null,
        carried_by_id: carriedById || null,
        contractor_id: contractorId || null,
        contractor_commission_amount: contractorCommissionOverride ? Number(contractorCommissionOverride) : null,
        notes,
        lines: payloadLines,
      });
      if (!res.success) {
        setFormSuccess("");
        rejectSubmission(res.message);
        return;
      }

      setLastInvoice({ id: res.invoiceId, number: res.invoiceNumber });

      if (approveImmediately) {
        const approvingText = `تم إنشاء الفاتورة ${res.invoiceNumber} — جارٍ الاعتماد وخصم المخزون…`;
        setFormSuccess(approvingText);
        setToastMessage({
          text: approvingText,
          tone: "success",
        });
        const approveRes = await approveSalesInvoice(res.invoiceId, approvalIdempotencyKey);
        if (!approveRes.success) {
          setFormSuccess("");
          setFormError(`تم حفظ الفاتورة ${res.invoiceNumber} كمسودة، لكن تعذر اعتمادها: ${approveRes.error}`);
          setToastMessage({
            text: `تم حفظ الفاتورة ${res.invoiceNumber} كمسودة، لكن تعذر اعتمادها: ${approveRes.error}`,
            tone: "error",
          });
          return;
        }
      }

        // If paid via transfer requiring proof/verification, create pending receipt linked to this invoice
      if (cappedPaidAmount > 0 && activePayMethod?.requires_verification) {
        const cashboxId = activePayMethod.cashbox_id || cashboxes[0]?.id;
        if (cashboxId) {
          const recRes = await createReceiptVoucherAction({
            organization_id: organizationId || undefined,
            cashbox_id: cashboxId,
            customer_id: parentCustomer?.id || selectedCustomerId,
            sales_invoice_id: res.invoiceId,
            payment_method_id: activePayMethod.id,
            receipt_date: docDate,
            amount: cappedPaidAmount,
            payment_method: activePayMethod.code,
            proof_image_url: proofPath,
            requires_verification: true,
            total_required_snapshot: totalAmount,
            previously_paid_snapshot: 0,
            notes: `تحويل ${activePayMethod.name_ar} لفاتورة رقم ${res.invoiceNumber} (بانتظار مراجعة المحاسب)`,
          });
          if (!recRes.success) {
            setFormError(`تم حفظ الفاتورة ${res.invoiceNumber}، لكن تعذر إنشاء إيصال التحويل المعلق: ${recRes.message}`);
            return;
          }
        }
      }

      setLastInvoice({ id: res.invoiceId, number: res.invoiceNumber });
      const successText = approveImmediately
        ? `تم إصدار واعتماد الفاتورة ${res.invoiceNumber} وخصم المخزون بنجاح.`
        : `تم حفظ الفاتورة كمسودة (${res.invoiceNumber}).`;
      setFormSuccess(successText);
      setToastMessage({ text: successText, tone: "success" });
      if (approveImmediately) {
        router.push(`/sales/${res.invoiceId}`);
      }
    } catch (error: any) {
      setFormSuccess("");
      setToastMessage(null);
      setFormError(error?.message ? String(error.message).replace(/^حدث خطأ:\s*/, "") : "تعذر إتمام العملية. حاول مرة أخرى.");
    } finally {
      submissionRef.current = false;
      setIsSubmitting(false);
      setSubmitMode(null);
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
    const fallback = prod?.baseUnitId
      ? [{ id: prod.baseUnitId, code: prod.baseUnitCode || "UNIT", name_ar: prod.baseUnitName || "وحدة" }]
      : [];
    if (!prod) return fallback;
    if (prod.steelDiameterMm) {
      const filtered = unitsList.filter((u) => ["TON", "KG"].includes(u.code.toUpperCase()));
      return filtered.length > 0 ? filtered : unitsList.length > 0 ? unitsList : fallback;
    }
    if (prod.bagWeightKg) {
      const filtered = unitsList.filter((u) => ["BAG", "TON", "KG"].includes(u.code.toUpperCase()));
      return filtered.length > 0 ? filtered : unitsList.length > 0 ? unitsList : fallback;
    }
    return unitsList.length > 0 ? unitsList : fallback;
  };

  const activeTierCode = parentCustomer?.tier ?? chosenCustomer?.tier ?? "RETAIL";
  const activeTierLabel = activeTierCode === "VIP" ? "VIP" : activeTierCode === "WHOLESALE" ? "جملة" : "قطاعي";

  const comboboxProducts: ComboboxProductItem[] = availableProducts.map((p) => {
    const unitLabel = formatUnitLabel(p.baseUnitCode, p.baseUnitName);
    const tierPrice = computePriceForUnit(p, p.baseUnitCode);
    const warehouseStock = warehouseId ? (availableStockByProduct[`${warehouseId}::${p.id}`] ?? 0) : null;
    return {
      id: p.id,
      code: p.code,
      barcode: p.barcode,
      name: p.name,
      unitLabel,
      tierPrice,
      warehouseStock,
    };
  });

  return (
    <AppShell
      title={docMode === "RESERVATION" ? "إنشاء إيصال حجز بضاعة (QR)" : "إصدار فاتورة مبيعات جديدة"}
      breadcrumb="المبيعات والحجوزات / مستند جديد"
    >
      {toastMessage && (
        <SuccessToast
          message={toastMessage.text}
          tone={toastMessage.tone}
          onClose={() => setToastMessage(null)}
        />
      )}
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
              onClick={() => {
                setDocMode("RESERVATION");
                setPaymentType("CREDIT");
                setPaidAmount(0);
              }}
              className={`px-4 py-2 rounded-lg text-xs font-extrabold transition-all flex items-center gap-2 ${
                docMode === "RESERVATION" ? "bg-nav text-white shadow-xs" : "text-muted hover:text-foreground"
              }`}
            >
              <BookmarkCheck className="w-4 h-4" />
              <span>إيصال حجز بضاعة بـ QR (بدون خصم مخزون)</span>
            </button>
          </div>
        </div>

        {/* Active Customer Reservations Banner */}
        {customerReservations.length > 0 && docMode === "INVOICE" && (
          <div className="p-4 bg-amber-50 border border-amber-200 rounded-card space-y-2">
            <div className="flex items-center justify-between flex-wrap gap-2">
              <div className="flex items-center gap-2 text-xs font-extrabold text-amber-900">
                <Layers className="w-4 h-4 text-amber-600" />
                <span>العميل ده عنده {formatArabicCount(customerReservations.length, ARABIC_PLURALS.reservationShort)} غير مصروف بالكامل! تقدر تسحب منهم مباشرة:</span>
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
              id="sales-customer-select"
              aria-invalid={Boolean(missingFieldKeys.customer)}
              value={selectedCustomerId}
              onChange={(e) => {
                const cid = e.target.value;
                setSelectedCustomerId(cid);
                setMissingFieldKeys((prev) => ({ ...prev, customer: false }));
                const c = availableCustomers.find((x) => x.id === cid);
                if (c) setPrintCustomerMode(c.printPref);
                const billing = c?.parentId
                  ? availableCustomers.find((x) => x.id === c.parentId) || c
                  : c;
                if (billing) {
                  setLines((prev) =>
                    prev.map((item) => {
                      if (!item.productId || item.customPriceOverride) return item;
                      const prod = availableProducts.find((p) => p.id === item.productId);
                      if (!prod) return item;
                      const factor = computeUnitFactor(prod, item.enteredUnitCode || prod.baseUnitCode);
                      const tierPrice =
                        billing.tier === "VIP"
                          ? prod.vipPrice
                          : billing.tier === "WHOLESALE"
                          ? prod.wholesalePrice
                          : prod.defaultPrice;
                      return { ...item, unitPrice: roundMoney(tierPrice * factor) };
                    })
                  );
                }
              }}
              className={`w-full h-9 px-3 bg-[#f8fafc] border rounded-element text-xs font-bold outline-none focus:border-brand ${
                missingFieldKeys.customer ? "border-rose-500 ring-1 ring-rose-300" : "border-border"
              }`}
            >
              <option value="">اختر العميل</option>
              {filteredCustomers.map((c) => {
                const validPhone = formatValidPhoneForDisplay(c.phone);
                return (
                  <option key={c.id} value={c.id}>
                    {c.parentId ? "↳ [فرعي] " : ""}
                    {c.name}{validPhone ? ` — ${validPhone}` : ""}
                  </option>
                );
              })}
            </select>
            {chosenCustomer && (
              <div className="mt-1.5 p-2 bg-blue-50 border border-blue-200 rounded-lg text-[11px] text-blue-900 flex items-center justify-between gap-2 flex-wrap">
                <span>الائتمان المتاح للعميل: {formatCurrency(Math.max(0, (parentCustomer?.creditLimit ?? chosenCustomer.creditLimit) - (parentCustomer?.currentBalance ?? chosenCustomer.currentBalance)))}</span>
                <span className="px-2 py-0.5 rounded-full bg-white border border-blue-200 font-extrabold text-[10px]">
                  شريحة السعر: {(parentCustomer?.tier ?? chosenCustomer.tier) === "VIP" ? "VIP" : (parentCustomer?.tier ?? chosenCustomer.tier) === "WHOLESALE" ? "جملة" : "قطاعي"}
                </span>
              </div>
            )}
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
              id="sales-warehouse-select"
              aria-invalid={Boolean(missingFieldKeys.warehouse)}
              value={warehouseId}
              onChange={(e) => {
                setWarehouseId(e.target.value);
                setMissingFieldKeys((prev) => ({ ...prev, warehouse: false }));
              }}
              className={`w-full h-9 px-3 bg-[#f8fafc] border rounded-element text-xs font-bold outline-none focus:border-brand ${
                missingFieldKeys.warehouse ? "border-rose-500 ring-1 ring-rose-300" : "border-border"
              }`}
            >
              <option value="">اختر المخزن</option>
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
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3">
            <div>
              <h2 className="text-sm font-extrabold text-foreground">
                بنود الأصناف (تسجيل مزدوج: الوزن + الأسياخ للحديد | الشكاير + الكيلو/الطن للأسمنت + التوالف)
              </h2>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="w-72 sm:w-80">
                <ProductCombobox
                  inputId="sales-quick-product-search"
                  items={comboboxProducts}
                  tierLabel={activeTierLabel}
                  leadingIcon="barcode"
                  clearOnSelect
                  showStock={Boolean(warehouseId)}
                  placeholder="ابحث بالاسم أو الكود أو الباركود لإضافة صنف…"
                  emptyMessage="لا يوجد صنف مطابق لهذا الكود أو الاسم"
                  onSelect={(item) => {
                    const product = availableProducts.find((p) => p.id === item.id);
                    if (product) addProductToInvoice(product);
                  }}
                />
              </div>
              <Button type="button" variant="soft" size="sm" onClick={handleAddLine}>
                <PlusCircle className="w-3.5 h-3.5" />
                <span>سطر فارغ</span>
              </Button>
            </div>
          </div>

          <div className="space-y-3">
            {lines.map((line, index) => {
              const prod = availableProducts.find((p) => p.id === line.productId);
              const allowedUnits = getAllowedUnitsForProduct(prod);
              const lineTotal = Math.max(0, line.enteredQty * line.unitPrice - (line.discount || 0));
              const availableStock = getAvailableStock(line);
              const stockWarning = getStockWarning(line);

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
                      <label htmlFor={`sales-line-product-${line.key}`} className="block text-[10px] font-bold text-muted mb-1">
                        #{index + 1} الصنف
                      </label>
                      <div className="flex gap-1.5">
                        <ProductCombobox
                          inputId={`sales-line-product-${line.key}`}
                          items={comboboxProducts}
                          value={line.productId}
                          tierLabel={activeTierLabel}
                          showStock={Boolean(warehouseId)}
                          placeholder="ابحث بالاسم أو الكود أو الباركود…"
                          emptyMessage="لا يوجد صنف مطابق لهذا الكود أو الاسم"
                          ariaInvalid={Boolean(missingFieldKeys.lines && !line.productId)}
                          className="min-w-0 flex-1"
                          onSelect={(item) => {
                            updateLineField(line.key, { productId: item.id });
                            setMissingFieldKeys((prev) => ({ ...prev, lines: false }));
                          }}
                          onClear={() => updateLineField(line.key, { productId: "", productSizeId: "", sizeLabel: "", unitPrice: 0 })}
                        />
                        <button type="button" onClick={() => setBarcodeScanLine(line.key)} className="inline-flex h-9 w-10 flex-shrink-0 items-center justify-center rounded-lg border border-border bg-white text-foreground hover:bg-gray-50" title="مسح باركود بالكاميرا" aria-label="مسح باركود بالكاميرا">
                          <Camera className="h-4 w-4" />
                        </button>
                      </div>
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
                      <label htmlFor={`sales-line-qty-${line.key}`} className="block text-[10px] font-bold text-muted mb-1">الكمية ({formatUnitLabel(line.enteredUnitCode)})</label>
                      <NumericInput
                        id={`sales-line-qty-${line.key}`}
                        step="0.001"
                        min="0.001"
                        value={line.enteredQty}
                        onChange={(e) => {
                          updateLineField(line.key, { enteredQty: Number(e.target.value) });
                          setMissingFieldKeys((prev) => ({ ...prev, lines: false }));
                        }}
                        aria-invalid={Boolean(getQuantityPrecisionError(line) || (missingFieldKeys.lines && line.enteredQty <= 0))}
                        aria-describedby={getQuantityPrecisionError(line) ? `quantity-error-${line.key}` : undefined}
                        className={`w-full h-9 px-2.5 bg-white border rounded-lg text-xs font-extrabold text-center ${
                          getQuantityPrecisionError(line) || (missingFieldKeys.lines && line.enteredQty <= 0) ? "border-rose-500 bg-rose-50/40" : "border-border"
                        }`}
                      />
                      {getQuantityPrecisionError(line) && (
                        <p id={`quantity-error-${line.key}`} role="alert" className="mt-1 text-[10px] font-bold text-rose-700">
                          {getQuantityPrecisionError(line)}
                        </p>
                      )}
                      {line.productId && warehouseId && !isDirectDropship && (
                        <p className={`mt-1 text-[10px] font-bold ${stockWarning ? "text-rose-700" : "text-emerald-700"}`}>
                          المتاح: {(availableStock / (line.conversionFactor || 1)).toFixed(3)} {formatUnitLabel(line.enteredUnitCode)}
                        </p>
                      )}
                      {stockWarning && (
                        <p role="alert" className="mt-1 text-[10px] font-bold text-rose-700">{stockWarning}</p>
                      )}
                    </div>

                    {/* Price */}
                    <div className="md:col-span-2">
                      <label className="block text-[10px] font-bold text-muted mb-1">
                        سعر الوحدة {line.isScrap ? "(سعر التالف)" : ""}
                      </label>
                      <NumericInput
                        step="0.5"
                        min="0"
                        value={roundMoney(line.unitPrice)}
                        onChange={(e) =>
                          updateLineField(line.key, {
                            unitPrice: roundMoney(e.target.value),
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

                  {/* Dual-Unit Weight (Ton <-> Kg) + Size + Notes + Scrap row */}
                  {(() => {
                    const lineSizes = productSizes.filter((s) => s.product_id === line.productId);
                    const chosenSz = lineSizes.find((s) => s.id === line.productSizeId);
                    const effBagKg = resolveEffectiveBagWeightKg({
                      sizeBagWeightKg: chosenSz?.bag_weight_kg,
                      productBagWeightKg: prod?.bagWeightKg,
                      brandDefaultBagWeightKg: prod?.brandBagWeightKg,
                    });
                    const activeDiameter = chosenSz?.diameter_mm || prod?.steelDiameterMm;
                    return (
                    <div className="grid grid-cols-1 sm:grid-cols-6 gap-3 pt-2 border-t border-dashed border-gray-200 items-end text-xs">
                      <div>
                        <label className="block text-[10px] text-gray-500 font-bold mb-0.5">الوزن بالطن</label>
                        <NumericInput
                          step="0.001"
                          min="0"
                          placeholder="بالطن"
                          value={line.weightTons}
                          onChange={(e) => updateLineField(line.key, { weightTons: e.target.value })}
                          className="w-full h-8 px-2 bg-white border border-gray-300 rounded-md text-xs font-bold text-brand-dark"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] text-gray-500 font-bold mb-0.5">الوزن بالكيلو (كجم){effBagKg ? ` · شيكارة ${effBagKg} كجم` : ""}</label>
                        <NumericInput
                          step="0.1"
                          min="0"
                          placeholder="بالكيلو"
                          value={line.weightKg}
                          onChange={(e) => updateLineField(line.key, { weightKg: e.target.value })}
                          className="w-full h-8 px-2 bg-white border border-gray-300 rounded-md text-xs font-bold"
                        />
                      </div>

                      {activeDiameter ? (
                        <div>
                          <label className="block text-[10px] text-gray-500 font-bold mb-0.5 flex items-center gap-1">
                            <Scale className="w-3 h-3 text-brand" />
                            <span>الأسياخ ({activeDiameter} مم)</span>
                          </label>
                          <NumericInput
                            min="0"
                            placeholder="عدد الأسياخ"
                            value={line.barsCount}
                            onChange={(e) => updateLineField(line.key, { barsCount: e.target.value })}
                            className="w-full h-8 px-2 bg-white border border-gray-300 rounded-md text-xs font-bold"
                          />
                        </div>
                      ) : (
                        <div>
                          <label className="block text-[10px] text-gray-500 font-bold mb-0.5">خصم الصنف (ج.م)</label>
                          <NumericInput
                            min="0"
                            step="0.01"
                            value={roundMoney(line.discount)}
                            onChange={(e) => updateLineField(line.key, { discount: roundMoney(e.target.value) })}
                            className="w-full h-8 px-2 bg-white border border-gray-300 rounded-md text-xs font-bold"
                          />
                        </div>
                      )}

                      <div>
                        <label className="block text-[10px] text-gray-500 font-bold mb-0.5">المقاس (اختياري)</label>
                        {lineSizes.length > 0 ? (
                          <select
                            value={line.productSizeId}
                            onChange={(e) => updateLineField(line.key, { productSizeId: e.target.value })}
                            className="w-full h-8 px-2 bg-white border border-brand/40 rounded-md text-xs font-extrabold"
                          >
                            <option value="">بدون مقاس</option>
                            {lineSizes.map((s) => {
                              const whSizeBal = warehouseId ? (sizeBalanceByWh[`${warehouseId}::${s.id}`] ?? 0) : Number(s.stock_qty || 0);
                              return (
                                <option key={s.id} value={s.id}>
                                  {s.size_label} (متاح {whSizeBal})
                                </option>
                              );
                            })}
                          </select>
                        ) : (
                          <div className="h-8 flex items-center text-[11px] text-gray-400">بدون مقاس</div>
                        )}
                      </div>

                      <div>
                        <label className="block text-[10px] text-gray-500 font-bold mb-0.5">ملاحظات البند</label>
                        <input
                          type="text"
                          placeholder="ملاحظة خاصة بالبند..."
                          value={line.lineNotes}
                          onChange={(e) => updateLineField(line.key, { lineNotes: e.target.value })}
                          className="w-full h-8 px-2 bg-white border border-gray-300 rounded-md text-xs"
                        />
                      </div>

                      <div className="space-y-1">
                        {activeDiameter && (
                          <div className="mb-1">
                            <label className="block text-[10px] text-gray-500 font-bold mb-0.5">خصم الصنف</label>
                            <NumericInput
                              min="0"
                              step="0.01"
                              value={roundMoney(line.discount)}
                              onChange={(e) => updateLineField(line.key, { discount: roundMoney(e.target.value) })}
                              className="w-full h-7 px-2 bg-white border border-gray-300 rounded-md text-xs font-bold"
                            />
                          </div>
                        )}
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
                          <span>توالف بسعر مخصص</span>
                        </label>
                        {line.isScrap && (
                          <input
                            type="text"
                            placeholder="سبب التلف..."
                            value={line.scrapReason}
                            onChange={(e) => updateLineField(line.key, { scrapReason: e.target.value })}
                            className="w-full h-7 px-2 bg-white border border-amber-300 rounded text-[11px]"
                          />
                        )}
                      </div>
                    </div>
                    );
                  })()}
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
                  onClick={() => {
                    setPaymentType(pt);
                    if (docMode === "RESERVATION") {
                      setPaidAmount(pt === "CASH" ? roundMoney(totalAmount) : 0);
                    }
                  }}
                  className={`py-2 px-3 rounded-lg text-xs font-bold border transition-all ${
                    paymentType === pt
                      ? "bg-brand-soft border-brand text-brand-dark"
                      : "bg-[#f8fafc] border-border text-muted hover:text-foreground"
                  }`}
                >
                  {docMode === "RESERVATION"
                    ? pt === "CASH"
                      ? "تحصيل كامل قيمة الحجز"
                      : pt === "CREDIT"
                        ? "بدون عربون"
                        : "تحصيل عربون"
                    : pt === "CASH"
                      ? "نقدي / كلي"
                      : pt === "CREDIT"
                        ? "آجل (على الحساب)"
                        : "دفع جزئي"}
                </button>
              ))}
            </div>

            {paymentType !== "CREDIT" && (
              <div className="space-y-3">
                <div>
                  <label htmlFor="sales-payment-method-select" className="block text-[11px] font-bold text-muted mb-1">
                    طريقة الدفع المستلمة (مضافة من الإعدادات) <span className="text-rose-600">*</span>
                  </label>
                  <select
                    id="sales-payment-method-select"
                    value={selectedPayMethodId}
                    onChange={(e) => {
                      setSelectedPayMethodId(e.target.value);
                      if (formError.includes("طريقة الدفع")) setFormError("");
                    }}
                    className={`w-full h-9 px-3 bg-[#f8fafc] border rounded-element text-xs font-bold ${
                      !selectedPayMethodId && cappedPaidAmount > 0 ? "border-rose-400 ring-1 ring-rose-300" : "border-border"
                    }`}
                  >
                    <option value="">اختر طريقة الدفع</option>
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
                  <NumericInput
                    min="0"
                    step="0.01"
                    max={roundMoney(totalAmount)}
                    value={roundMoney(cappedPaidAmount)}
                    onChange={(e) => setPaidAmount(roundMoney(e.target.value))}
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

            {docMode === "INVOICE" && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3 bg-gray-50 rounded-xl border border-gray-200 text-xs">
                <div>
                  <label className="block text-[11px] font-bold text-muted mb-1">مندوب التوصيل / السائق</label>
                  <select value={deliveredById} onChange={(e) => setDeliveredById(e.target.value)} className="w-full h-9 px-2 bg-white border rounded-lg font-bold">
                    <option value="">غير محدد</option>
                    {staffList.map((s) => {
                      const info = formatEmployeeDisplayName({ fullName: s.full_name, roleCode: s.role_code, jobTitle: s.job_title, fallbackArabicName: adminDisplayName });
                      return (
                        <option key={s.id} value={s.id}>
                          {info.primary}{s.role_code === "DELIVERY" ? " (مندوب توصيل)" : ""}
                        </option>
                      );
                    })}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-muted mb-1">مسؤول التحميل (المحمّل)</label>
                  <select value={loadedById} onChange={(e) => setLoadedById(e.target.value)} className="w-full h-9 px-2 bg-white border rounded-lg font-bold">
                    <option value="">غير محدد</option>
                    {staffList.map((s) => {
                      const info = formatEmployeeDisplayName({ fullName: s.full_name, roleCode: s.role_code, jobTitle: s.job_title, fallbackArabicName: adminDisplayName });
                      return <option key={s.id} value={s.id}>{info.primary}</option>;
                    })}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-muted mb-1">الشيّال / العتّال</label>
                  <select value={carriedById} onChange={(e) => setCarriedById(e.target.value)} className="w-full h-9 px-2 bg-white border rounded-lg font-bold">
                    <option value="">غير محدد</option>
                    {staffList.map((s) => {
                      const info = formatEmployeeDisplayName({ fullName: s.full_name, roleCode: s.role_code, jobTitle: s.job_title, fallbackArabicName: adminDisplayName });
                      return <option key={s.id} value={s.id}>{info.primary}</option>;
                    })}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-muted mb-1">المقاول الوسيط (اختياري للعمولة)</label>
                  <select value={contractorId} onChange={(e) => setContractorId(e.target.value)} className="w-full h-9 px-2 bg-white border rounded-lg font-bold">
                    <option value="">بيع مباشر بدون مقاول</option>
                    {contractorsList.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name_ar} ({c.commission_type === "PERCENT" ? `${c.commission_value}%` : `${c.commission_value} ج.م`})
                      </option>
                    ))}
                  </select>
                </div>
                {contractorId && (
                  <div className="sm:col-span-2">
                    <label className="block text-[11px] font-bold text-muted mb-1">قيمة عمولة المقاول لهذه الفاتورة (تُحسب تلقائياً أو عدّلها)</label>
                    <NumericInput
                      step="0.01"
                      min="0"
                      placeholder="اتركه فارغاً للحساب التلقائي"
                      value={contractorCommissionOverride}
                      onChange={(e) => setContractorCommissionOverride(e.target.value)}
                      onBlur={() => setContractorCommissionOverride((v) => v.trim() ? String(roundMoney(v)) : "")}
                      className="w-full h-9 px-2 bg-white border rounded-lg font-bold"
                    />
                  </div>
                )}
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
                <span>{hasRealLineForTotals ? formatCurrency(subtotal) : "—"}</span>
              </div>

              <div className="flex items-center justify-between text-xs">
                <span className="font-bold text-muted">ضريبة القيمة المضافة:</span>
                <strong className="text-amber-700">{hasRealLineForTotals ? formatCurrency(vatAmount) : "—"}</strong>
              </div>

              <div className="flex items-center justify-between text-xs">
                <span className="font-bold text-muted">خصم إضافي على الفاتورة:</span>
                  <NumericInput
                  min="0"
                  step="0.01"
                  value={roundMoney(invoiceDiscount)}
                  onChange={(e) => setInvoiceDiscount(roundMoney(e.target.value))}
                  className="w-28 h-8 px-2 text-center border border-border rounded-lg font-bold"
                />
              </div>

              <div className="flex items-center justify-between text-xs">
                <span className="font-bold text-muted flex items-center gap-1">
                  <Truck className="w-3.5 h-3.5" />
                  <span>النولون / المشال المحمّل:</span>
                </span>
                  <NumericInput
                  min="0"
                  step="0.01"
                  value={roundMoney(freightCharge)}
                  onChange={(e) => setFreightCharge(roundMoney(e.target.value))}
                  className="w-28 h-8 px-2 text-center border border-border rounded-lg font-bold"
                />
              </div>

              <div className="pt-3 border-t border-border flex justify-between items-center">
                <span className="text-base font-extrabold">الإجمالي المستحق:</span>
                <span className="text-2xl font-black text-brand">{hasRealLineForTotals ? formatCurrency(totalAmount) : "—"}</span>
              </div>

              <div className="p-3 bg-gray-50 rounded-xl border border-gray-200 flex justify-between text-xs font-bold">
                <span>المدفوع الآن: {hasRealLineForTotals ? formatCurrency(cappedPaidAmount) : "—"}</span>
                <span className={remainingBalance > 0 ? "text-rose-700" : "text-emerald-700"}>
                  المتبقي: {hasRealLineForTotals ? formatCurrency(remainingBalance) : "—"}
                </span>
              </div>
            </div>

            <div aria-live="assertive" aria-atomic="true" className="min-h-0">
              {formError && <div role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-bold text-rose-800">{formError}</div>}
            </div>
            <div aria-live="polite" aria-atomic="true" className="min-h-0">
              {formSuccess && (
                <div role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-bold text-emerald-800">
                  <p>{formSuccess}</p>
                  {lastInvoice && <Link href={`/sales/${lastInvoice.id}`} className="mt-1 inline-block underline">فتح الفاتورة {lastInvoice.number}</Link>}
                </div>
              )}
            </div>

            <div className="space-y-2 pt-2">
              {docMode === "INVOICE" && !salesFormComplete && incompleteReasons.length > 0 && !isSubmitting && (
                <p role="status" className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] font-bold text-amber-900">
                  لاستكمال اعتماد الفاتورة: {incompleteReasons.join(" • ")}
                </p>
              )}
              <div className="flex flex-wrap gap-2">
              {docMode === "RESERVATION" ? (
                <Button
                  type="button"
                  variant="dark"
                  className="w-full h-11 text-sm"
                  disabled={isSubmitting || uploadingProof}
                  onClick={() => handleSubmit(false)}
                >
                  {isSubmitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <BookmarkCheck className="w-4 h-4" />}
                  <span>{isSubmitting ? "جارٍ التسجيل…" : "إصدار إيصال حجز بالباركود (QR)"}</span>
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
                    {submitMode === "DRAFT" ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
                    <span>{submitMode === "DRAFT" ? "جارٍ حفظ المسودة…" : "حفظ كمسودة"}</span>
                  </Button>
                  <Button
                    type="button"
                    variant="default"
                    className="flex-[2] h-11 text-sm"
                    disabled={isSubmitting || uploadingProof || !salesFormComplete}
                    onClick={() => handleSubmit(true)}
                  >
                    {submitMode === "APPROVE" ? <Loader2 className="w-4 h-4 animate-spin" /> : <CheckCircle2 className="w-4 h-4" />}
                    <span>{submitMode === "APPROVE" ? "جارٍ الإنشاء والاعتماد…" : "اعتماد الفاتورة وصرف المخزن الآن"}</span>
                  </Button>
                </>
              )}
              </div>
            </div>
          </div>
        </div>
      </div>
      {barcodeScanLine && (
        <BarcodeScanner
          onClose={() => setBarcodeScanLine(null)}
          onDetected={(value) => {
            const product = availableProducts.find((item) => item.barcode === value || item.code === value);
            setBarcodeScanLine(null);
            if (!product) {
              setFormError(`لم يتم العثور على صنف بالباركود ${value}.`);
              return;
            }
            updateLineField(barcodeScanLine, { productId: product.id });
          }}
        />
      )}
    </AppShell>
  );
}
