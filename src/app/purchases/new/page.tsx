"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowRight,
  PlusCircle,
  Trash2,
  CheckCircle2,
  Building2,
  Truck,
  Scale,
  DollarSign,
  Layers,
  Search,
  X,
} from "lucide-react";
import { AppShell } from "@/components/layout/app-shell";
import { Button } from "@/components/ui/button";
import { NumericInput } from "@/components/ui/numeric-input";
import { formatCurrency, roundMoney } from "@/lib/utils";
import { validateDocumentDate } from "@/lib/validation";
import { isProductionRuntime, isTestEntityName, isTestProductRecord } from "@/lib/product-guards";
import { createClient } from "@/lib/supabase/client";
import { createGoodsReceiptAction } from "@/server/actions/purchases";
import { formatWeightKg, formatWeightTons, kgToTons, tonsToKg } from "@/lib/weight-conversion";

interface ProductOption {
  id: string;
  code: string;
  barcode?: string | null;
  name: string;
  unit: string;
  unitCode: string;
  unitId: string;
  bagWeightKg: number | null;
}

interface ProductSizeOption {
  id: string;
  product_id: string;
  size_label: string;
}

interface ReceiptLine {
  key: string;
  productId: string;
  productSizeId: string;
  sizeLabel: string;
  quantity: number;
  weightTons: number;
  weightKg: number;
  unit: string;
  unitCode: string;
  unitId: string;
  bagWeightKg: number | null;
  unitPrice: number;
  total: number;
}

export default function NewGoodsReceiptPage() {
  const router = useRouter();
  const [organizationId, setOrganizationId] = useState("");
  const [suppliers, setSuppliers] = useState<Array<{ id: string; name_ar: string }>>([]);
  const [warehouses, setWarehouses] = useState<Array<{ id: string; name_ar: string }>>([]);
  const [availableProducts, setAvailableProducts] = useState<ProductOption[]>([]);
  const [productSizes, setProductSizes] = useState<ProductSizeOption[]>([]);
  const [supplierId, setSupplierId] = useState("");
  const [warehouseId, setWarehouseId] = useState("");
  const [receiptDate, setReceiptDate] = useState(new Date().toISOString().slice(0, 10));
  const [optionsLoading, setOptionsLoading] = useState(true);
  const [optionsError, setOptionsError] = useState("");
  const [supplierInvoiceRef, setSupplierInvoiceRef] = useState("");
  const [truckPlate, setTruckPlate] = useState("");
  const [grossWeight, setGrossWeight] = useState(0);
  const [tareWeight, setTareWeight] = useState(0);

  // Landed costs expenses
  const [freightAmount, setFreightAmount] = useState(0);
  const [unloadingAmount, setUnloadingAmount] = useState(0);
  const [weighingAmount, setWeighingAmount] = useState(0);

  const [notes, setNotes] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Lines
  const [lines, setLines] = useState<ReceiptLine[]>([]);
  const [isProductPickerOpen, setIsProductPickerOpen] = useState(false);
  const [productSearch, setProductSearch] = useState("");
  const [barcodeInput, setBarcodeInput] = useState("");
  const [formBannerError, setFormBannerError] = useState("");

  useEffect(() => {
    const loadOptions = async () => {
      setOptionsLoading(true);
      setOptionsError("");
      try {
        const supabase = createClient();
        const { data: { user }, error: userError } = await supabase.auth.getUser();
        if (userError || !user) throw new Error("سجّل الدخول أولًا لإدارة أذون الاستلام");

        const { data: profile, error: profileError } = await supabase
          .from("profiles")
          .select("organization_id")
          .eq("id", user.id)
          .single();
        if (profileError || !profile) throw new Error("تعذر تحديد مؤسسة المستخدم الحالي");
        setOrganizationId(profile.organization_id);

        const [supplierResult, warehouseResult, productResult, unitResult, sizeResult] = await Promise.all([
          supabase.from("suppliers").select("id,name_ar").eq("organization_id", profile.organization_id).eq("is_active", true).order("name_ar"),
          supabase.from("warehouses").select("id,name_ar").eq("organization_id", profile.organization_id).eq("is_active", true).order("name_ar"),
          supabase.from("products").select("id,code,barcode,name_ar,base_unit_id,bag_weight_kg").eq("organization_id", profile.organization_id).eq("is_active", true).order("name_ar"),
          supabase.from("units").select("id,code,name_ar"),
          supabase.from("product_sizes").select("id,product_id,size_label").eq("organization_id", profile.organization_id).eq("is_active", true).order("sort_order"),
        ]);
        const optionError = supplierResult.error || warehouseResult.error || productResult.error || unitResult.error;
        if (optionError) throw optionError;

        const unitInfo = new Map((unitResult.data || []).map((unit) => [unit.id, unit]));
        const hideTest = isProductionRuntime();
        const products = (productResult.data || [])
          .filter((product: any) => !hideTest || !isTestProductRecord({ name_ar: product.name_ar, code: product.code, barcode: product.barcode }))
          .flatMap((product: any) => {
            const u = unitInfo.get(product.base_unit_id);
            return u
              ? [{
                  id: product.id,
                  code: product.code,
                  barcode: product.barcode || null,
                  name: product.name_ar,
                  unit: u.name_ar,
                  unitCode: u.code || "UNIT",
                  unitId: product.base_unit_id,
                  bagWeightKg: product.bag_weight_kg ? Number(product.bag_weight_kg) : null,
                }]
              : [];
          });
        setProductSizes((sizeResult.data || []).filter((s: any) => !hideTest || !isTestEntityName(s.size_label)));
        const supplierOptions = (supplierResult.data || []).filter((s: any) => !hideTest || !isTestEntityName(s.name_ar));
        const warehouseOptions = warehouseResult.data || [];
        setSuppliers(supplierOptions);
        setWarehouses(warehouseOptions);
        setAvailableProducts(products);
      } catch (error) {
        setOptionsError(error instanceof Error ? error.message : "تعذر تحميل بيانات الاستلام");
      } finally {
        setOptionsLoading(false);
      }
    };

    void loadOptions();
  }, []);

  const netWeightCalculated = Math.max(0, grossWeight - tareWeight);
  const totalLinesWeightKg = lines.reduce((sum, l) => {
    if (l.weightKg > 0) return sum + l.weightKg;
    if (l.unitCode === "TON") return sum + l.quantity * 1000;
    if (l.unitCode === "KG") return sum + l.quantity;
    if (l.unitCode === "BAG") return sum + l.quantity * (l.bagWeightKg || 50);
    return sum;
  }, 0);
  const weightMismatchWarning = netWeightCalculated > 0 && totalLinesWeightKg > netWeightCalculated * 1.05
    ? `تحذير: إجمالي وزن البضاعة (${totalLinesWeightKg.toLocaleString("en-US")} كجم) يتجاوز الوزن الصافي المسجل على البسكول (${netWeightCalculated.toLocaleString("en-US")} كجم).`
    : "";
  const baseMaterialsTotal = roundMoney(lines.reduce((sum, l) => sum + l.total, 0));
  const totalLandedExpenses = roundMoney(freightAmount + unloadingAmount + weighingAmount);
  const totalLandedCost = roundMoney(baseMaterialsTotal + totalLandedExpenses);

  const totalQuantity = lines.reduce((sum, l) => sum + l.quantity, 0);
  const extraCostPerUnit = totalQuantity > 0 ? totalLandedExpenses / totalQuantity : 0;
  const matchingProducts = availableProducts.filter((product) =>
    `${product.name} ${product.code} ${product.barcode || ""}`.toLocaleLowerCase().includes(productSearch.trim().toLocaleLowerCase())
  );

  const handleAddLine = () => {
    setProductSearch("");
    setIsProductPickerOpen(true);
    setTimeout(() => {
      document.getElementById("purchase-product-picker")?.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }, 50);
  };

  const handleSelectProduct = (product: ProductOption) => {
    const initialTons = product.unitCode === "TON" ? 1 : product.unitCode === "BAG" ? kgToTons(product.bagWeightKg || 50) : 0;
    const initialKg = product.unitCode === "TON" ? 1000 : product.unitCode === "KG" ? 1 : product.unitCode === "BAG" ? (product.bagWeightKg || 50) : 0;
    setLines((current) => [
      ...current,
      {
        key: crypto.randomUUID(),
        productId: product.id,
        productSizeId: "",
        sizeLabel: "",
        quantity: 1,
        weightTons: initialTons,
        weightKg: initialKg,
        unit: product.unit,
        unitCode: product.unitCode,
        unitId: product.unitId,
        bagWeightKg: product.bagWeightKg,
        unitPrice: 0,
        total: 0,
      },
    ]);
    setIsProductPickerOpen(false);
  };

  const handleProductChange = (key: string, prodId: string) => {
    const prod = availableProducts.find((p) => p.id === prodId);
    if (!prod) return;

    setLines((prev) =>
      prev.map((l) =>
        l.key === key
          ? {
              ...l,
              productId: prod.id,
              unit: prod.unit,
              unitId: prod.unitId,
              total: l.quantity * l.unitPrice,
            }
          : l
      )
    );
  };

  const handleQtyPriceChange = (
    key: string,
    field: "quantity" | "unitPrice",
    val: number
  ) => {
    setLines((prev) =>
      prev.map((l) => {
        if (l.key === key) {
          const qty = field === "quantity" ? val : l.quantity;
          const price = field === "unitPrice" ? val : l.unitPrice;
          return {
            ...l,
            [field]: val,
            total: roundMoney(qty * price),
          };
        }
        return l;
      })
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormBannerError("");
    if (lines.length === 0) {
      setFormBannerError("يرجى إضافة صنف واحد على الأقل.");
      return;
    }
    if (!organizationId || !supplierId || !warehouseId || lines.some((line) => !line.productId || !line.unitId)) {
      setFormBannerError("أكمل اختيار المورد والمخزن المستلم والأصناف أولاً.");
      return;
    }
    const dateErr = validateDocumentDate(receiptDate, { label: "تاريخ الاستلام" });
    if (dateErr) {
      setFormBannerError(dateErr);
      document.getElementById("purchase-receipt-date")?.focus();
      return;
    }
    if (weightMismatchWarning && !window.confirm(`${weightMismatchWarning}\nهل تريد المتابعة والاعتماد رغم فرق الوزن؟`)) {
      return;
    }

    setIsSubmitting(true);
    try {
      const expenses = [];
      if (freightAmount > 0) {
        expenses.push({ expense_type: "FREIGHT" as const, amount: freightAmount });
      }
      if (unloadingAmount > 0) {
        expenses.push({ expense_type: "UNLOADING_MASHAL" as const, amount: unloadingAmount });
      }
      if (weighingAmount > 0) {
        expenses.push({ expense_type: "WEIGHING" as const, amount: weighingAmount });
      }

      const result = await createGoodsReceiptAction({
        organization_id: organizationId,
        warehouse_id: warehouseId,
        supplier_id: supplierId,
        supplier_invoice_ref: supplierInvoiceRef.trim() || undefined,
        receipt_date: receiptDate,
        truck_plate: truckPlate.trim() || null,
        gross_weight_kg: grossWeight,
        tare_weight_kg: tareWeight,
        net_weight_kg: netWeightCalculated,
        notes,
        lines: lines.map((l) => ({
          product_id: l.productId,
          product_size_id: l.productSizeId || null,
          size_label_snap: l.sizeLabel || null,
          received_qty: l.quantity,
          entered_unit_id: l.unitId,
          purchase_unit_price: l.unitPrice,
        })),
        expenses,
      });
      if (!result.success) {
        setFormBannerError(result.message);
        return;
      }

      alert(
        `تم اعتماد وترحيل إذن الاستلام (${result.receiptNumber}) وإضافة رصيد البضاعة للمخزن بنجاح.`
      );
      router.push("/purchases");
    } catch (err: any) {
      setFormBannerError(err?.message || "تعذر تسجيل إذن الاستلام.");
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <AppShell title="تسجيل استلام بضاعة وتوريد" breadcrumb="المشتريات / استلام جديد">
      {/* Top Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-6">
        <div className="flex items-center gap-3">
          <Link href="/purchases">
            <Button variant="outline" size="icon">
              <ArrowRight className="w-4 h-4 text-foreground" />
            </Button>
          </Link>
          <div>
            <h1 className="text-xl font-extrabold text-foreground">
              تسجيل إذن استلام بضاعة ومصاريف التوريد
            </h1>
            <p className="text-muted text-xs">
              مطابقة أوزان البسكول، توزيع النولون والعتالة، وإضافة رصيد البضاعة للمخزن بتكلفتها الفعلية.
            </p>
          </div>
        </div>

        <Button
          variant="default"
          onClick={handleSubmit}
          disabled={isSubmitting || optionsLoading || availableProducts.length === 0 || !supplierId || !warehouseId}
        >
          <CheckCircle2 className="w-4 h-4" />
          <span>{isSubmitting ? "جارٍ الترحيل..." : "اعتماد وترحيل الاستلام"}</span>
        </Button>
      </div>

      {optionsError && <p role="alert" className="mb-4 rounded-lg border border-red-200 bg-red-50 p-3 text-xs font-bold text-red-800">{optionsError}</p>}
      {formBannerError && <p role="alert" className="mb-4 rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs font-bold text-rose-800">{formBannerError}</p>}
      {weightMismatchWarning && <p role="alert" className="mb-4 rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs font-bold text-amber-900">{weightMismatchWarning}</p>}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Main Details (2 Cols) */}
        <div className="lg:col-span-2 space-y-6">
          {/* Header Card */}
          <div className="bg-surface border border-border rounded-card p-5 shadow-card">
            <h2 className="text-sm font-extrabold text-foreground mb-4 pb-2 border-b border-border">
              بيانات المورد والشحنة
            </h2>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
              <div>
                <label className="block text-muted font-bold mb-1 flex items-center gap-1">
                  <Building2 className="w-3.5 h-3.5 text-brand" />
                  <span>المورد / المصنع</span>
                </label>
                <select
                  value={supplierId}
                  onChange={(e) => setSupplierId(e.target.value)}
                  className="w-full bg-[#f8fafc] border border-border rounded-element p-2 text-xs font-bold text-foreground outline-none focus:border-brand"
                >
                  <option value="">اختر المورد</option>
                  {suppliers.map((supplier) => <option key={supplier.id} value={supplier.id}>{supplier.name_ar}</option>)}
                </select>
              </div>

              <div>
                <label className="block text-muted font-bold mb-1 flex items-center gap-1">
                  <Building2 className="w-3.5 h-3.5 text-brand" />
                  <span>المخزن المستلم</span>
                </label>
                <select
                  value={warehouseId}
                  onChange={(e) => setWarehouseId(e.target.value)}
                  className="w-full bg-[#f8fafc] border border-border rounded-element p-2 text-xs font-bold text-foreground outline-none focus:border-brand"
                >
                  <option value="">اختر المخزن</option>
                  {warehouses.map((warehouse) => <option key={warehouse.id} value={warehouse.id}>{warehouse.name_ar}</option>)}
                </select>
              </div>

              <div>
                <label htmlFor="purchase-receipt-date" className="block text-muted font-bold mb-1">تاريخ الاستلام الفعلي</label>
                <input
                  id="purchase-receipt-date"
                  type="date"
                  min={`${new Date().getFullYear()}-01-01`}
                  max={new Date().toISOString().slice(0, 10)}
                  value={receiptDate}
                  onChange={(e) => { setReceiptDate(e.target.value); setFormBannerError(""); }}
                  className="w-full bg-[#f8fafc] border border-border rounded-element p-2 text-xs font-bold text-foreground outline-none focus:border-brand"
                />
              </div>

              <div>
                <label className="block text-muted font-bold mb-1">رقم بوليصة / فاتورة المورد</label>
                <input
                  type="text"
                  placeholder="INV-SUP-8954"
                  value={supplierInvoiceRef}
                  onChange={(e) => setSupplierInvoiceRef(e.target.value)}
                  className="w-full bg-[#f8fafc] border border-border rounded-element p-2 text-xs font-bold text-foreground outline-none focus:border-brand"
                />
              </div>
            </div>
          </div>

          {/* Weighbridge Card */}
          <div className="bg-surface border border-border rounded-card p-5 shadow-card">
            <h2 className="text-sm font-extrabold text-foreground mb-4 pb-2 border-b border-border flex items-center gap-2">
              <Scale className="w-4 h-4 text-brand" />
              <span>بيانات الشاحنة والميزان البسكول</span>
            </h2>

            <div className="grid grid-cols-1 sm:grid-cols-4 gap-4 text-xs">
              <div>
                <label className="block text-muted font-bold mb-1 flex items-center gap-1">
                  <Truck className="w-3.5 h-3.5 text-muted" />
                  <span>رقم لوحة الشاحنة</span>
                </label>
                <input
                  type="text"
                  placeholder="أ ب ج 1234"
                  value={truckPlate}
                  onChange={(e) => setTruckPlate(e.target.value)}
                  className="w-full bg-[#f8fafc] border border-border rounded-element p-2 text-xs font-bold text-foreground outline-none focus:border-brand"
                />
              </div>

              <div>
                <label className="block text-muted font-bold mb-1">الوزن القائم (كجم / طن)</label>
                <div className="grid grid-cols-2 gap-1.5">
                  <NumericInput
                    placeholder="كجم"
                    value={grossWeight || ""}
                    onChange={(e) => setGrossWeight(parseFloat(e.target.value) || 0)}
                    className="w-full bg-[#f8fafc] border border-border rounded-element p-2 text-xs font-bold text-foreground outline-none focus:border-brand"
                  />
                  <NumericInput
                    step="0.001"
                    placeholder="طن"
                    value={grossWeight ? formatWeightTons(kgToTons(grossWeight)) : ""}
                    onChange={(e) => setGrossWeight(tonsToKg(parseFloat(e.target.value) || 0))}
                    className="w-full bg-[#f8fafc] border border-border rounded-element p-2 text-xs font-bold text-brand-dark outline-none focus:border-brand"
                  />
                </div>
              </div>

              <div>
                <label className="block text-muted font-bold mb-1">الوزن الفارغ (كجم / طن)</label>
                <div className="grid grid-cols-2 gap-1.5">
                  <NumericInput
                    placeholder="كجم"
                    value={tareWeight || ""}
                    onChange={(e) => setTareWeight(parseFloat(e.target.value) || 0)}
                    className="w-full bg-[#f8fafc] border border-border rounded-element p-2 text-xs font-bold text-foreground outline-none focus:border-brand"
                  />
                  <NumericInput
                    step="0.001"
                    placeholder="طن"
                    value={tareWeight ? formatWeightTons(kgToTons(tareWeight)) : ""}
                    onChange={(e) => setTareWeight(tonsToKg(parseFloat(e.target.value) || 0))}
                    className="w-full bg-[#f8fafc] border border-border rounded-element p-2 text-xs font-bold text-brand-dark outline-none focus:border-brand"
                  />
                </div>
              </div>

              <div>
                <label className="block text-muted font-bold mb-1">الوزن الصافي المعتمد</label>
                <div className="p-2 bg-[#f8fafc] border border-border rounded-element text-xs font-extrabold text-status-green">
                  {(netWeightCalculated / 1000).toFixed(3)} طن ({netWeightCalculated} كجم)
                </div>
              </div>
            </div>
          </div>

          {/* Materials Table */}
          <div className="bg-surface border border-border rounded-card p-5 shadow-card">
            <h2 className="text-sm font-extrabold text-foreground mb-4 pb-2 border-b border-border">
              أصناف البضاعة المستلمة
            </h2>

            <div className="overflow-x-auto">
              <table className="w-full text-right text-xs">
                <thead>
                  <tr className="bg-[#f8fafc] text-muted border-b border-border">
                    <th className="py-2.5 px-3 font-bold">المادة والمقاس</th>
                    <th className="py-2.5 px-3 font-bold w-24">الكمية</th>
                    <th className="py-2.5 px-3 font-bold w-40">الوزن (طن ⇄ كجم)</th>
                    <th className="py-2.5 px-3 font-bold w-20">الوحدة</th>
                    <th className="py-2.5 px-3 font-bold w-32">سعر الشراء</th>
                    <th className="py-2.5 px-3 font-bold w-32">الإجمالي</th>
                    <th className="py-2.5 px-3 font-bold w-12" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {lines.length === 0 && (
                    <tr><td colSpan={7} className="py-6 text-center text-muted">أضف بندًا لبدء تسجيل الاستلام</td></tr>
                  )}
                  {lines.map((line) => {
                    const lineSizes = productSizes.filter((s) => s.product_id === line.productId);
                    return (
                    <tr key={line.key}>
                      <td className="py-3 px-3 space-y-1">
                        <select
                          value={line.productId}
                          onChange={(e) => handleProductChange(line.key, e.target.value)}
                          className="w-full bg-[#f8fafc] border border-border rounded-element p-1.5 text-xs font-bold text-foreground outline-none focus:border-brand"
                        >
                          <option value="">اختر الصنف</option>
                          {availableProducts.map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.name}
                            </option>
                          ))}
                        </select>
                        {lineSizes.length > 0 && (
                          <select
                            value={line.productSizeId}
                            onChange={(e) => {
                              const sz = lineSizes.find((x) => x.id === e.target.value);
                              setLines((curr) => curr.map((item) => item.key === line.key ? { ...item, productSizeId: e.target.value, sizeLabel: sz?.size_label || "" } : item));
                            }}
                            className="w-full bg-white border border-border rounded-element p-1 text-[11px] font-bold"
                          >
                            <option value="">بدون مقاس</option>
                            {lineSizes.map((s) => <option key={s.id} value={s.id}>{s.size_label}</option>)}
                          </select>
                        )}
                      </td>
                      <td className="py-3 px-3">
                        <NumericInput
                          step="0.001"
                          min="0.001"
                          value={line.quantity}
                            onChange={(e) => {
                            const qty = parseFloat(e.target.value) || 0;
                            setLines((curr) => curr.map((item) => {
                              if (item.key !== line.key) return item;
                              const nextKg = item.unitCode === "TON"
                                ? tonsToKg(qty)
                                : item.unitCode === "KG"
                                  ? qty
                                  : item.unitCode === "BAG"
                                    ? qty * (item.bagWeightKg || 50)
                                    : item.weightKg;
                              const nextTons = item.unitCode === "TON"
                                ? qty
                                : nextKg > 0
                                  ? kgToTons(nextKg)
                                  : item.weightTons;
                              return { ...item, quantity: qty, weightTons: nextTons, weightKg: nextKg, total: roundMoney(qty * item.unitPrice) };
                            }));
                          }}
                          className="w-full bg-[#f8fafc] border border-border rounded-element p-1.5 text-xs font-bold text-foreground outline-none focus:border-brand"
                        />
                      </td>
                      <td className="py-3 px-3">
                        <div className="grid grid-cols-2 gap-1">
                          <NumericInput
                            step="0.001"
                            min="0"
                            placeholder="طن"
                            value={line.weightTons ? formatWeightTons(line.weightTons) : ""}
                            onChange={(e) => {
                              const tons = parseFloat(e.target.value) || 0;
                              const kg = tonsToKg(tons);
                              setLines((curr) => curr.map((item) => {
                                if (item.key !== line.key) return item;
                                const qty = item.unitCode === "TON" ? tons : item.unitCode === "KG" ? kg : item.quantity;
                                return { ...item, weightTons: tons, weightKg: kg, quantity: qty, total: roundMoney(qty * item.unitPrice) };
                              }));
                            }}
                            className="w-full bg-white border border-border rounded p-1 text-[11px] font-bold text-center"
                          />
                          <NumericInput
                            step="1"
                            min="0"
                            placeholder="كجم"
                            value={line.weightKg ? formatWeightKg(line.weightKg) : ""}
                            onChange={(e) => {
                              const kg = parseFloat(e.target.value) || 0;
                              const tons = kgToTons(kg);
                              setLines((curr) => curr.map((item) => {
                                if (item.key !== line.key) return item;
                                const qty = item.unitCode === "TON" ? tons : item.unitCode === "KG" ? kg : item.quantity;
                                return { ...item, weightTons: tons, weightKg: kg, quantity: qty, total: roundMoney(qty * item.unitPrice) };
                              }));
                            }}
                            className="w-full bg-white border border-border rounded p-1 text-[11px] font-bold text-center"
                          />
                        </div>
                      </td>
                      <td className="py-3 px-3 font-bold text-muted">{line.unit}</td>
                      <td className="py-3 px-3">
                        <NumericInput
                          step="0.01"
                          min="0"
                          value={roundMoney(line.unitPrice)}
                          onChange={(e) =>
                            handleQtyPriceChange(
                              line.key,
                              "unitPrice",
                              roundMoney(e.target.value)
                            )
                          }
                          className="w-full bg-[#f8fafc] border border-border rounded-element p-1.5 text-xs font-bold text-foreground outline-none focus:border-brand"
                        />
                      </td>
                      <td className="py-3 px-3 font-extrabold text-foreground">
                        {formatCurrency(line.total)}
                      </td>
                      <td className="py-3 px-3">
                        <button type="button" title="حذف البند" onClick={() => setLines((current) => current.filter((item) => item.key !== line.key))} className="text-red-600 hover:text-red-800">
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </td>
                    </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <Button type="button" variant="outline" onClick={handleAddLine} disabled={optionsLoading || availableProducts.length === 0}>
                <PlusCircle className="h-4 w-4" />
                <span>{optionsLoading ? "جاري تحميل الأصناف..." : "إضافة صنف"}</span>
              </Button>
              <input
                type="text"
                value={barcodeInput}
                onChange={(e) => setBarcodeInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key !== "Enter") return;
                  e.preventDefault();
                  const q = barcodeInput.trim().toLocaleLowerCase();
                  if (!q) return;
                  const found = availableProducts.find(
                    (p) => (p.barcode || "").toLocaleLowerCase() === q || p.code.toLocaleLowerCase() === q
                  );
                  if (found) {
                    handleSelectProduct(found);
                    setBarcodeInput("");
                    setFormBannerError("");
                  } else {
                    setFormBannerError(`لم يتم العثور على صنف بالباركود أو الكود: ${barcodeInput}`);
                  }
                }}
                placeholder="امسح الباركود أو اكتب كود الصنف واضغط Enter..."
                className="h-9 min-w-[220px] flex-1 rounded-element border border-border bg-[#f8fafc] px-3 text-xs outline-none focus:border-brand"
              />
            </div>
            {!optionsLoading && availableProducts.length === 0 && (
              <p className="mt-2 text-xs text-muted">
                لا توجد أصناف نشطة مسجلة. <Link href="/products" className="font-bold text-brand hover:underline">إدارة الأصناف</Link>
              </p>
            )}
            {isProductPickerOpen && (
              <div id="purchase-product-picker" className="mt-3 space-y-3 rounded-element border border-border bg-white p-3">
                <div className="flex items-center gap-2">
                  <div className="relative flex-1">
                    <Search className="absolute right-3 top-2.5 h-4 w-4 text-muted" />
                    <input
                      autoFocus
                      value={productSearch}
                      onChange={(event) => setProductSearch(event.target.value)}
                      placeholder="ابحث باسم الصنف أو كوده..."
                      aria-label="البحث في الأصناف المسجلة"
                      className="h-9 w-full rounded-element border border-border bg-[#f8fafc] pr-9 pl-3 text-xs outline-none focus:border-brand"
                    />
                  </div>
                  <Button type="button" size="icon" variant="outline" title="إغلاق قائمة الأصناف" onClick={() => setIsProductPickerOpen(false)}>
                    <X className="h-4 w-4" />
                  </Button>
                </div>
                <div className="max-h-56 divide-y divide-border overflow-y-auto rounded-element border border-border">
                  {matchingProducts.length === 0 ? (
                    <p className="p-4 text-center text-xs text-muted">لا توجد أصناف تطابق البحث</p>
                  ) : matchingProducts.map((product) => (
                    <button
                      key={product.id}
                      type="button"
                      onClick={() => handleSelectProduct(product)}
                      className="flex w-full items-center justify-between gap-3 p-3 text-right text-xs hover:bg-[#f8fafc] focus:bg-[#f8fafc] focus:outline-none"
                    >
                      <span className="font-bold text-foreground">{product.name}<span className="mr-2 text-[10px] text-muted">{product.code}</span></span>
                      <span className="shrink-0 text-muted">{product.unit}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Right Side: Landed Costs Breakdown (1 Col) */}
        <div className="space-y-6">
          <div className="bg-surface border border-border rounded-card p-5 shadow-card">
            <h2 className="text-sm font-extrabold text-foreground mb-4 pb-2 border-b border-border flex items-center gap-2">
              <Layers className="w-4 h-4 text-brand" />
              <span>مصاريف التوريد والنولون والعتالة</span>
            </h2>

            <div className="space-y-3 text-xs">
              <div>
                <label className="block text-muted font-bold mb-1">
                  نولون ونقل الشاحنة (ج.م)
                </label>
                <NumericInput
                  min="0"
                  step="0.01"
                  value={roundMoney(freightAmount)}
                  onChange={(e) => setFreightAmount(roundMoney(e.target.value))}
                  className="w-full bg-[#f8fafc] border border-border rounded-element p-2 text-xs font-bold text-foreground outline-none focus:border-brand"
                />
              </div>

              <div>
                <label className="block text-muted font-bold mb-1">
                  عتالة ومشال تفريغ (ج.م)
                </label>
                <NumericInput
                  min="0"
                  step="0.01"
                  value={roundMoney(unloadingAmount)}
                  onChange={(e) => setUnloadingAmount(roundMoney(e.target.value))}
                  className="w-full bg-[#f8fafc] border border-border rounded-element p-2 text-xs font-bold text-foreground outline-none focus:border-brand"
                />
              </div>

              <div>
                <label className="block text-muted font-bold mb-1">
                  رسوم الميزان البسكول (ج.م)
                </label>
                <NumericInput
                  min="0"
                  step="0.01"
                  value={roundMoney(weighingAmount)}
                  onChange={(e) => setWeighingAmount(roundMoney(e.target.value))}
                  className="w-full bg-[#f8fafc] border border-border rounded-element p-2 text-xs font-bold text-foreground outline-none focus:border-brand"
                />
              </div>

              <div className="pt-3 border-t border-border space-y-2">
                <div className="flex items-center justify-between text-muted">
                  <span>سعر شراء البضاعة الصافي:</span>
                  <span className="font-bold text-foreground">
                    {formatCurrency(baseMaterialsTotal)}
                  </span>
                </div>
                <div className="flex items-center justify-between text-muted">
                  <span>إجمالي مصاريف التوريد:</span>
                  <span className="font-bold text-status-blue">
                    +{formatCurrency(totalLandedExpenses)}
                  </span>
                </div>
                <div className="flex items-center justify-between text-muted">
                  <span>إضافة التكلفة للوحدة:</span>
                  <span className="font-bold text-brand">
                    +{extraCostPerUnit.toFixed(2)} ج.م / وحدة
                  </span>
                </div>

                <div className="pt-2 border-t border-border flex items-center justify-between text-sm">
                  <strong className="font-extrabold text-foreground">
                    إجمالي تكلفة الشحنة الشاملة
                  </strong>
                  <strong className="font-extrabold text-brand text-base">
                    {formatCurrency(totalLandedCost)}
                  </strong>
                </div>
              </div>
            </div>

            <Button
              variant="default"
              className="w-full mt-6"
              onClick={handleSubmit}
              disabled={isSubmitting || optionsLoading || availableProducts.length === 0 || !supplierId || !warehouseId}
            >
              <CheckCircle2 className="w-4 h-4" />
              <span>{isSubmitting ? "جارٍ الاعتماد والترحيل..." : "اعتماد وترحيل الاستلام للمخزون"}</span>
            </Button>
          </div>
        </div>
      </div>
    </AppShell>
  );
}
