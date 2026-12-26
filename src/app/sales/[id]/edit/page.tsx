"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { ArrowRight, PlusCircle, Trash2, Save, AlertTriangle } from "lucide-react";
import { AppShell } from "@/components/layout/app-shell";
import { Button } from "@/components/ui/button";
import { NumericInput } from "@/components/ui/numeric-input";
import { formatCurrency, roundMoney } from "@/lib/utils";
import { createClient } from "@/lib/supabase/client";
import { editSalesInvoiceAction, approveSalesInvoice } from "@/server/actions/sales";
import { calculateVatAmount, resolveEffectiveVatRate, resolveLineVatRate, type VatRateEntry } from "@/lib/sales-tax";
import { kgToTons, tonsToKg } from "@/lib/weight-conversion";

export default function EditSalesInvoicePage() {
  const params = useParams();
  const router = useRouter();
  const invoiceId = params?.id as string;

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [invoiceNumber, setInvoiceNumber] = useState("");
  const [invoiceStatus, setInvoiceStatus] = useState("");
  const [customerId, setCustomerId] = useState("");
  const [warehouseId, setWarehouseId] = useState("");
  const [invoiceDate, setInvoiceDate] = useState("");
  const [paymentType, setPaymentType] = useState<"CASH" | "CREDIT" | "SPLIT">("CASH");
  const [discountAmount, setDiscountAmount] = useState(0);
  const [freightCharge, setFreightCharge] = useState(0);
  const [paidAmount, setPaidAmount] = useState(0);
  const [notes, setNotes] = useState("");
  const [editReason, setEditReason] = useState("");
  const [formError, setFormError] = useState<string | null>(null);

  const [customers, setCustomers] = useState<any[]>([]);
  const [warehouses, setWarehouses] = useState<any[]>([]);
  const [products, setProducts] = useState<any[]>([]);
  const [productSizes, setProductSizes] = useState<any[]>([]);
  const [companyVatRates, setCompanyVatRates] = useState<VatRateEntry[]>([{ rate: 14, effective_from: "1900-01-01" }]);
  const [units, setUnits] = useState<any[]>([]);
  const [lines, setLines] = useState<any[]>([]);

  useEffect(() => {
    const supabase = createClient();
    const load = async () => {
      const [{ data: inv }, { data: custs }, { data: whs }, { data: prods }, { data: szs }, { data: un }, { data: org }] =
        await Promise.all([
          supabase.from("sales_invoices").select("*, sales_invoice_lines(*)").eq("id", invoiceId).single(),
          supabase.from("customers").select("id,name_ar,parent_customer_id").eq("is_active", true).order("name_ar"),
          supabase.from("warehouses").select("id,name_ar").eq("is_active", true),
          supabase.from("products").select("id,name_ar,base_unit_id,current_sale_price,bag_weight_kg,vat_exempt,vat_rate_override").eq("is_active", true),
          supabase.from("product_sizes").select("id,product_id,size_label").eq("is_active", true).order("sort_order"),
          supabase.from("units").select("id,code,name_ar"),
          supabase.from("organizations").select("settings").single(),
        ]);

      setCustomers(custs || []);
      setWarehouses(whs || []);
      setProducts(prods || []);
      setProductSizes(szs || []);
      setUnits(un || []);
      const savedVatRates = Array.isArray(org?.settings?.vat_rates)
        ? org.settings.vat_rates.filter((entry: any) => typeof entry?.effective_from === "string" && Number.isFinite(Number(entry.rate)))
        : [];
      setCompanyVatRates(savedVatRates.length > 0
        ? savedVatRates.map((entry: any) => ({ rate: Number(entry.rate), effective_from: entry.effective_from }))
        : [{ rate: 14, effective_from: "1900-01-01" }]);

      if (inv) {
        setInvoiceNumber(inv.invoice_number);
        setInvoiceStatus(inv.status);
        setCustomerId(inv.sub_customer_id || inv.customer_id || "");
        setWarehouseId(inv.warehouse_id);
        setInvoiceDate(inv.invoice_date);
        setPaymentType(inv.payment_type || "CASH");
        setDiscountAmount(roundMoney(inv.discount_amount));
        setFreightCharge(roundMoney(inv.freight_charge));
        setPaidAmount(roundMoney(inv.paid_amount));
        setNotes(inv.notes || "");

        const activeLines = (inv.sales_invoice_lines || []).filter((l: any) => !l.is_superseded);
        setLines(
          activeLines.map((l: any) => ({
            key: l.id,
            product_id: l.product_id,
            product_size_id: l.product_size_id || "",
            size_label_snap: l.size_label_snap || "",
            line_notes: l.line_notes || "",
            entered_quantity: Number(l.entered_quantity),
            entered_unit_id: l.entered_unit_id,
            conversion_factor: Number(l.conversion_factor || 1),
            unit_price: roundMoney(l.unit_price_snap),
            line_discount: roundMoney(l.line_discount),
            bars_count: l.bars_count ? String(l.bars_count) : "",
            weight_kg: l.weight_kg ? String(l.weight_kg) : "",
            weight_tons: l.weight_kg ? String(kgToTons(Number(l.weight_kg))) : "",
            is_scrap: Boolean(l.is_scrap),
            scrap_reason: l.scrap_reason || "",
            custom_price_override: Boolean(l.custom_price_override),
          }))
        );
      }
      setLoading(false);
    };
    if (invoiceId) void load();
  }, [invoiceId]);

  const subtotal = roundMoney(lines.reduce(
    (s, l) => s + Math.max(0, roundMoney(l.entered_quantity * l.unit_price - (l.line_discount || 0))),
    0
  ));
  const discountForTax = Math.min(Math.max(0, discountAmount), Math.max(0, subtotal));
  const companyVatRate = resolveEffectiveVatRate({ vat_rates: companyVatRates }, invoiceDate);
  const taxAmount = roundMoney(lines.reduce((sum, line) => {
    const lineAmount = Math.max(0, roundMoney(line.entered_quantity * line.unit_price - (line.line_discount || 0)));
    const discountShare = subtotal > 0 ? discountForTax * lineAmount / subtotal : 0;
    const product = products.find((item) => item.id === line.product_id);
    const rate = resolveLineVatRate(product || {}, companyVatRate);
    return sum + calculateVatAmount(Math.max(0, lineAmount - discountShare), rate);
  }, 0));
  const total = Math.max(0, roundMoney(subtotal - discountAmount + freightCharge + taxAmount));

  const saveEdit = async (approveAfterSave: boolean) => {
    setFormError(null);
    if (!editReason.trim()) {
      setFormError("يجب كتابة سبب تعديل الفاتورة للرقابة قبل الحفظ.");
      return;
    }
    setSaving(true);
    try {
      const selectedCustomer = customers.find((customer) => customer.id === customerId);
      const parentCustomerId = selectedCustomer?.parent_customer_id || selectedCustomer?.id || null;
      const res = await editSalesInvoiceAction({
        invoice_id: invoiceId,
        edit_reason: editReason,
        customer_id: parentCustomerId,
        sub_customer_id: selectedCustomer?.parent_customer_id ? selectedCustomer.id : null,
        warehouse_id: warehouseId,
        invoice_date: invoiceDate,
        payment_type: paymentType,
        discount_amount: discountAmount,
        freight_charge: freightCharge,
        paid_amount: roundMoney(paidAmount),
        notes,
        lines: lines.map((l) => ({
          product_id: l.product_id,
          product_size_id: l.product_size_id || null,
          size_label_snap: l.size_label_snap || null,
          entered_quantity: Number(l.entered_quantity),
          entered_unit_id: l.entered_unit_id,
          conversion_factor: Number(l.conversion_factor || 1),
          base_quantity: Number((l.entered_quantity * (l.conversion_factor || 1)).toFixed(3)),
          unit_price: Number(l.unit_price),
          line_discount: Number(l.line_discount || 0),
          bars_count: l.bars_count ? parseInt(l.bars_count, 10) : null,
          weight_kg: l.weight_kg ? parseFloat(l.weight_kg) : null,
          is_scrap: l.is_scrap,
          scrap_reason: l.scrap_reason || null,
          line_notes: l.line_notes || null,
          custom_price_override: l.custom_price_override,
        })),
      });
      if (!res?.success) {
        setFormError(res?.error || "تعذر حفظ تعديلات الفاتورة.");
        return;
      }

      if (approveAfterSave && invoiceStatus === "DRAFT") {
        const approveRes = await approveSalesInvoice(invoiceId);
        if (!approveRes?.success) {
          setFormError(approveRes?.error || "تم حفظ التعديل كمسودة، لكن تعذر الاعتماد.");
          return;
        }
      }

      router.push(`/sales/${invoiceId}`);
    } catch (err: any) {
      setFormError(err?.message || "تعذر حفظ تعديلات الفاتورة.");
    } finally {
      setSaving(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    await saveEdit(false);
  };

  if (loading) {
    return <AppShell title="تعديل فاتورة" breadcrumb="المبيعات / تعديل"><div className="p-8 text-center">جاري تحميل بيانات الفاتورة...</div></AppShell>;
  }

  return (
    <AppShell title={`تعديل فاتورة ${invoiceNumber}`} breadcrumb="المبيعات / تعديل فاتورة">
      <form onSubmit={handleSave} className="max-w-5xl mx-auto space-y-5">
        <div className="flex items-center justify-between">
          <Link href={`/sales/${invoiceId}`} className="flex items-center gap-1.5 text-xs font-bold text-muted hover:text-foreground">
            <ArrowRight className="w-4 h-4" />
            <span>العودة للفاتورة</span>
          </Link>
          <span className="text-xs font-bold bg-amber-100 text-amber-900 px-3 py-1 rounded-full">
            الحالة الحالية: {invoiceStatus === "APPROVED" ? "معتمدة" : invoiceStatus === "COMPLETED" ? "مكتملة" : invoiceStatus === "DRAFT" ? "مسودة" : invoiceStatus === "CANCELLED" ? "ملغاة" : "غير معروفة"}
          </span>
        </div>

        <div className="bg-surface border border-border rounded-card p-5 grid grid-cols-1 md:grid-cols-3 gap-4">
          <div>
            <label className="block text-xs font-bold mb-1">العميل</label>
            <select value={customerId} onChange={(e) => setCustomerId(e.target.value)} className="w-full h-9 px-3 border rounded-lg text-xs font-bold">
              {customers.map((c) => (
                <option key={c.id} value={c.id}>{c.parent_customer_id ? "↳ [فرعي] " : ""}{c.name_ar}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-bold mb-1">المخزن</label>
            <select value={warehouseId} onChange={(e) => setWarehouseId(e.target.value)} className="w-full h-9 px-3 border rounded-lg text-xs font-bold">
              {warehouses.map((w) => (
                <option key={w.id} value={w.id}>{w.name_ar}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-bold mb-1">التاريخ</label>
            <input type="date" value={invoiceDate} onChange={(e) => setInvoiceDate(e.target.value)} className="w-full h-9 px-3 border rounded-lg text-xs font-bold" />
          </div>
        </div>

        <div className="bg-surface border border-border rounded-card p-5 space-y-3">
          <div className="flex items-center justify-between border-b pb-2">
            <h2 className="text-sm font-extrabold">بنود الفاتورة</h2>
            <Button
              type="button"
              size="sm"
              variant="soft"
              onClick={() => {
                const first = products[0];
                if (!first) return;
                setLines((prev) => [
                  ...prev,
                  {
                    key: `new-${Date.now()}`,
                    product_id: first.id,
                    entered_quantity: 1,
                    entered_unit_id: first.base_unit_id,
                    conversion_factor: 1,
                    unit_price: roundMoney(first.current_sale_price),
                    line_discount: 0,
                    bars_count: "",
                    weight_kg: "",
                    is_scrap: false,
                    scrap_reason: "",
                    custom_price_override: false,
                  },
                ]);
              }}
            >
              <PlusCircle className="w-3.5 h-3.5" />
              <span>إضافة بند</span>
            </Button>
          </div>

          {lines.map((l, idx) => {
            const lineSizes = productSizes.filter((s) => s.product_id === l.product_id);
            return (
            <div key={l.key} className="p-3 bg-gray-50 rounded-xl border grid grid-cols-1 md:grid-cols-12 gap-2 items-end text-xs">
              <div className="md:col-span-3">
                <label className="block text-[10px] text-muted font-bold mb-1">#{idx + 1} الصنف</label>
                <select
                  value={l.product_id}
                  onChange={(e) => {
                    const p = products.find((x) => x.id === e.target.value);
                    const firstSz = productSizes.find((s) => s.product_id === e.target.value);
                    setLines((prev) => prev.map((row) => row.key === l.key ? { ...row, product_id: e.target.value, product_size_id: firstSz?.id || "", size_label_snap: firstSz?.size_label || "", entered_unit_id: p?.base_unit_id || row.entered_unit_id, unit_price: roundMoney(p?.current_sale_price ?? row.unit_price) } : row));
                  }}
                  className="w-full h-9 px-2 bg-white border rounded-lg font-bold"
                >
                  {products.map((p) => <option key={p.id} value={p.id}>{p.name_ar}</option>)}
                </select>
              </div>
              <div className="md:col-span-2">
                <label className="block text-[10px] text-muted font-bold mb-1">الكمية</label>
                <NumericInput
                  step="0.001"
                  value={l.entered_quantity}
                  onChange={(e) => {
                    const nextQty = Number(e.target.value);
                    setLines((prev) => prev.map((r) => {
                      if (r.key !== l.key) return r;
                      let nextWeightKg = r.weight_kg;
                      let nextWeightTons = r.weight_tons;
                      const prevQty = Number(r.entered_quantity || 0);
                      const prevKg = Number(r.weight_kg || 0);
                      if (nextQty > 0) {
                        if (prevQty > 0 && prevKg > 0) {
                          const kgPerUnit = prevKg / prevQty;
                          const calcKg = Number((nextQty * kgPerUnit).toFixed(3));
                          nextWeightKg = String(calcKg);
                          nextWeightTons = String(kgToTons(calcKg));
                        } else {
                          const prod = products.find((p) => p.id === r.product_id);
                          const unit = units.find((u) => u.id === r.entered_unit_id);
                          if (unit?.code === "TON") {
                            nextWeightTons = String(nextQty);
                            nextWeightKg = String(tonsToKg(nextQty));
                          } else if (unit?.code === "KG") {
                            nextWeightKg = String(nextQty);
                            nextWeightTons = String(kgToTons(nextQty));
                          } else if (prod?.bag_weight_kg) {
                            const calcKg = Number((nextQty * Number(prod.bag_weight_kg)).toFixed(3));
                            nextWeightKg = String(calcKg);
                            nextWeightTons = String(kgToTons(calcKg));
                          }
                        }
                      } else {
                        nextWeightKg = "";
                        nextWeightTons = "";
                      }
                      return { ...r, entered_quantity: nextQty, weight_kg: nextWeightKg, weight_tons: nextWeightTons };
                    }));
                  }}
                  className="w-full h-9 px-2 bg-white border rounded-lg text-center font-bold"
                />
              </div>
              <div className="md:col-span-2">
                <label className="block text-[10px] text-muted font-bold mb-1">الوزن (طن / كجم)</label>
                <div className="grid grid-cols-2 gap-1">
                  <NumericInput
                    step="0.001"
                    placeholder="طن"
                    value={l.weight_tons || ""}
                    onChange={(e) => {
                      const t = e.target.value;
                      const kg = t ? String(tonsToKg(Number(t))) : "";
                      setLines((prev) => prev.map((r) => r.key === l.key ? { ...r, weight_tons: t, weight_kg: kg } : r));
                    }}
                    className="w-full h-9 px-1 bg-white border rounded-lg text-center"
                  />
                  <NumericInput
                    step="1"
                    placeholder="كجم"
                    value={l.weight_kg || ""}
                    onChange={(e) => {
                      const k = e.target.value;
                      const tons = k ? String(kgToTons(Number(k))) : "";
                      setLines((prev) => prev.map((r) => r.key === l.key ? { ...r, weight_kg: k, weight_tons: tons } : r));
                    }}
                    className="w-full h-9 px-1 bg-white border rounded-lg text-center"
                  />
                </div>
              </div>
              <div className="md:col-span-2">
                <label className="block text-[10px] text-muted font-bold mb-1">المقاس والأسياخ</label>
                {lineSizes.length > 0 ? (
                  <select
                    value={l.product_size_id || ""}
                    onChange={(e) => {
                      const sz = lineSizes.find((s) => s.id === e.target.value);
                      setLines((prev) => prev.map((r) => r.key === l.key ? { ...r, product_size_id: e.target.value, size_label_snap: sz?.size_label || "" } : r));
                    }}
                    className="w-full h-9 px-2 bg-white border rounded-lg font-bold"
                  >
                    <option value="">اختر المقاس</option>
                    {lineSizes.map((s) => <option key={s.id} value={s.id}>{s.size_label}</option>)}
                  </select>
                ) : (
                  <NumericInput
                    placeholder="أسياخ"
                    value={l.bars_count}
                    onChange={(e) => setLines((prev) => prev.map((r) => r.key === l.key ? { ...r, bars_count: e.target.value } : r))}
                    className="w-full h-9 px-2 bg-white border rounded-lg text-center"
                  />
                )}
              </div>
              <div className="md:col-span-1">
                <label className="block text-[10px] text-muted font-bold mb-1">السعر</label>
                <NumericInput
                  step="0.5"
                  value={roundMoney(l.unit_price)}
                  onChange={(e) => setLines((prev) => prev.map((r) => r.key === l.key ? { ...r, unit_price: roundMoney(e.target.value), custom_price_override: true } : r))}
                  className="w-full h-9 px-2 bg-white border rounded-lg text-center font-bold"
                />
              </div>
              <div className="md:col-span-1">
                <label className="block text-[10px] text-muted font-bold mb-1">خصم البند</label>
                <NumericInput
                  step="0.5"
                  min="0"
                  value={roundMoney(l.line_discount || 0)}
                  onChange={(e) => setLines((prev) => prev.map((r) => r.key === l.key ? { ...r, line_discount: Math.max(0, roundMoney(e.target.value)) } : r))}
                  className="w-full h-9 px-2 bg-white border rounded-lg text-center font-bold"
                />
              </div>
              <div className="md:col-span-1 flex items-center justify-between gap-2">
                <span className="font-black text-[11px]">{formatCurrency(Math.max(0, l.entered_quantity * l.unit_price - (l.line_discount || 0)))}</span>
                {lines.length > 1 && (
                  <button type="button" onClick={() => setLines((prev) => prev.filter((r) => r.key !== l.key))} className="text-rose-600 p-1">
                    <Trash2 className="w-4 h-4" />
                  </button>
                )}
              </div>
            </div>
            );
          })}
        </div>

        <div className="bg-surface border border-border rounded-card p-5 grid grid-cols-1 md:grid-cols-2 gap-4 items-center">
          <div className="space-y-3">
            <div>
              <label className="block text-xs font-bold mb-1 text-rose-700">سبب التعديل (إجباري لسجل المراقبة)*</label>
              <input
                type="text"
                required
                placeholder="مثال: تصحيح وزن الميزان / تعديل سعر التوالف باتفاق الإدارة"
                value={editReason}
                onChange={(e) => setEditReason(e.target.value)}
                className="w-full h-10 px-3 border border-rose-300 rounded-lg text-xs font-bold"
              />
            </div>
            <div className="grid grid-cols-3 gap-2">
              <div>
                <label className="block text-[11px] font-bold mb-1">الخصم</label>
                <NumericInput step="0.01" value={roundMoney(discountAmount)} onChange={(e) => setDiscountAmount(roundMoney(e.target.value))} className="w-full h-9 px-2 border rounded-lg text-xs font-bold" />
              </div>
              <div>
                <label className="block text-[11px] font-bold mb-1">النولون</label>
                <NumericInput step="0.01" value={roundMoney(freightCharge)} onChange={(e) => setFreightCharge(roundMoney(e.target.value))} className="w-full h-9 px-2 border rounded-lg text-xs font-bold" />
              </div>
              <div>
                <label className="block text-[11px] font-bold mb-1">المدفوع</label>
                <NumericInput step="0.01" value={roundMoney(paidAmount)} onChange={(e) => setPaidAmount(roundMoney(e.target.value))} className="w-full h-9 px-2 border rounded-lg text-xs font-bold" />
              </div>
            </div>
            <div>
              <label className="block text-[11px] font-bold mb-1">ملاحظات الفاتورة</label>
              <textarea
                rows={2}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="ملاحظات إضافية على الفاتورة أو التسليم..."
                className="w-full p-2 border rounded-lg text-xs"
              />
            </div>
          </div>

          <div className="bg-gray-50 p-4 rounded-xl border space-y-3 text-center">
            {formError && (
              <div role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-bold text-rose-700 text-right">
                {formError}
              </div>
            )}
            <div className="text-xs text-muted font-bold">الإجمالي الجديد بعد التعديل</div>
            <div className="flex justify-between text-xs"><span>ضريبة القيمة المضافة</span><strong>{formatCurrency(taxAmount)}</strong></div>
            <div className="text-2xl font-black text-brand">{formatCurrency(total)}</div>
            {invoiceStatus === "DRAFT" ? (
              <div className="flex flex-col gap-2">
                <Button type="submit" variant="outline" disabled={saving} className="w-full h-10">
                  <Save className="w-4 h-4" />
                  <span>{saving ? "جاري الحفظ..." : "حفظ التعديل كمسودة"}</span>
                </Button>
                <Button type="button" disabled={saving} onClick={() => void saveEdit(true)} className="w-full h-11">
                  <Save className="w-4 h-4" />
                  <span>{saving ? "جاري الحفظ والاعتماد..." : "حفظ واعتماد الفاتورة"}</span>
                </Button>
              </div>
            ) : (
              <Button type="submit" disabled={saving} className="w-full h-11">
                <Save className="w-4 h-4" />
                <span>{saving ? "جاري حفظ التعديلات..." : "اعتماد وحفظ تعديل الفاتورة"}</span>
              </Button>
            )}
          </div>
        </div>
      </form>
    </AppShell>
  );
}
