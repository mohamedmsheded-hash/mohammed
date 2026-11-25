"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { ArrowRight, PlusCircle, Trash2, Save, AlertTriangle } from "lucide-react";
import { AppShell } from "@/components/layout/app-shell";
import { Button } from "@/components/ui/button";
import { formatCurrency } from "@/lib/utils";
import { createClient } from "@/lib/supabase/client";
import { editSalesInvoiceAction } from "@/server/actions/sales";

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

  const [customers, setCustomers] = useState<any[]>([]);
  const [warehouses, setWarehouses] = useState<any[]>([]);
  const [products, setProducts] = useState<any[]>([]);
  const [units, setUnits] = useState<any[]>([]);
  const [lines, setLines] = useState<any[]>([]);

  useEffect(() => {
    const supabase = createClient();
    const load = async () => {
      const [{ data: inv }, { data: custs }, { data: whs }, { data: prods }, { data: un }] =
        await Promise.all([
          supabase.from("sales_invoices").select("*, sales_invoice_lines(*)").eq("id", invoiceId).single(),
          supabase.from("customers").select("id,name_ar,parent_customer_id").eq("is_active", true).order("name_ar"),
          supabase.from("warehouses").select("id,name_ar").eq("is_active", true),
          supabase.from("products").select("id,name_ar,base_unit_id,current_sale_price").eq("is_active", true),
          supabase.from("units").select("id,code,name_ar"),
        ]);

      setCustomers(custs || []);
      setWarehouses(whs || []);
      setProducts(prods || []);
      setUnits(un || []);

      if (inv) {
        setInvoiceNumber(inv.invoice_number);
        setInvoiceStatus(inv.status);
        setCustomerId(inv.sub_customer_id || inv.customer_id || "");
        setWarehouseId(inv.warehouse_id);
        setInvoiceDate(inv.invoice_date);
        setPaymentType(inv.payment_type || "CASH");
        setDiscountAmount(Number(inv.discount_amount || 0));
        setFreightCharge(Number(inv.freight_charge || 0));
        setPaidAmount(Number(inv.paid_amount || 0));
        setNotes(inv.notes || "");

        const activeLines = (inv.sales_invoice_lines || []).filter((l: any) => !l.is_superseded);
        setLines(
          activeLines.map((l: any) => ({
            key: l.id,
            product_id: l.product_id,
            entered_quantity: Number(l.entered_quantity),
            entered_unit_id: l.entered_unit_id,
            conversion_factor: Number(l.conversion_factor || 1),
            unit_price: Number(l.unit_price_snap),
            line_discount: Number(l.line_discount || 0),
            bars_count: l.bars_count ? String(l.bars_count) : "",
            weight_kg: l.weight_kg ? String(l.weight_kg) : "",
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

  const subtotal = lines.reduce(
    (s, l) => s + Math.max(0, l.entered_quantity * l.unit_price - (l.line_discount || 0)),
    0
  );
  const total = Math.max(0, subtotal - discountAmount + freightCharge);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editReason.trim()) {
      alert("يجب كتابة سبب تعديل الفاتورة للرقابة قبل الحفظ");
      return;
    }
    setSaving(true);
    try {
      await editSalesInvoiceAction({
        invoice_id: invoiceId,
        edit_reason: editReason,
        customer_id: customerId || null,
        warehouse_id: warehouseId,
        invoice_date: invoiceDate,
        payment_type: paymentType,
        discount_amount: discountAmount,
        freight_charge: freightCharge,
        paid_amount: paidAmount,
        notes,
        lines: lines.map((l) => ({
          product_id: l.product_id,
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
          custom_price_override: l.custom_price_override,
        })),
      });
      alert(`تم تعديل الفاتورة ${invoiceNumber} وإعادة احتساب المخزون والحسابات بنجاح!`);
      router.push(`/sales/${invoiceId}`);
    } catch (err: any) {
      alert(err.message);
    } finally {
      setSaving(false);
    }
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
            الحالة الحالية: {invoiceStatus}
          </span>
        </div>

        <div className="p-3.5 bg-amber-50 border border-amber-200 rounded-card text-xs text-amber-900 flex items-start gap-2.5">
          <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
          <div>
            <strong>تنبيه رقابي:</strong> حفظ التعديلات يعيد احتساب رصيد المخزون وطبقات التكلفة وحساب العميل والخزينة تلقائياً، ويحتفظ بنسخة كاملة قبل وبعد التعديل في سجل المراقبة.
          </div>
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
                    unit_price: Number(first.current_sale_price),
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

          {lines.map((l, idx) => (
            <div key={l.key} className="p-3 bg-gray-50 rounded-xl border grid grid-cols-1 md:grid-cols-12 gap-2 items-end text-xs">
              <div className="md:col-span-4">
                <label className="block text-[10px] text-muted font-bold mb-1">#{idx + 1} الصنف</label>
                <select
                  value={l.product_id}
                  onChange={(e) => {
                    const p = products.find((x) => x.id === e.target.value);
                    setLines((prev) => prev.map((row) => row.key === l.key ? { ...row, product_id: e.target.value, entered_unit_id: p?.base_unit_id || row.entered_unit_id, unit_price: Number(p?.current_sale_price || row.unit_price) } : row));
                  }}
                  className="w-full h-9 px-2 bg-white border rounded-lg font-bold"
                >
                  {products.map((p) => <option key={p.id} value={p.id}>{p.name_ar}</option>)}
                </select>
              </div>
              <div className="md:col-span-2">
                <label className="block text-[10px] text-muted font-bold mb-1">الكمية</label>
                <input
                  type="number"
                  step="0.001"
                  value={l.entered_quantity}
                  onChange={(e) => setLines((prev) => prev.map((r) => r.key === l.key ? { ...r, entered_quantity: Number(e.target.value) } : r))}
                  className="w-full h-9 px-2 bg-white border rounded-lg text-center font-bold"
                />
              </div>
              <div className="md:col-span-2">
                <label className="block text-[10px] text-muted font-bold mb-1">الأسياخ / كجم</label>
                <input
                  type="number"
                  placeholder="أسياخ"
                  value={l.bars_count}
                  onChange={(e) => setLines((prev) => prev.map((r) => r.key === l.key ? { ...r, bars_count: e.target.value } : r))}
                  className="w-full h-9 px-2 bg-white border rounded-lg text-center"
                />
              </div>
              <div className="md:col-span-2">
                <label className="block text-[10px] text-muted font-bold mb-1">السعر</label>
                <input
                  type="number"
                  step="0.5"
                  value={l.unit_price}
                  onChange={(e) => setLines((prev) => prev.map((r) => r.key === l.key ? { ...r, unit_price: Number(e.target.value), custom_price_override: true } : r))}
                  className="w-full h-9 px-2 bg-white border rounded-lg text-center font-bold"
                />
              </div>
              <div className="md:col-span-2 flex items-center justify-between gap-2">
                <span className="font-black">{formatCurrency(l.entered_quantity * l.unit_price - (l.line_discount || 0))}</span>
                {lines.length > 1 && (
                  <button type="button" onClick={() => setLines((prev) => prev.filter((r) => r.key !== l.key))} className="text-rose-600 p-1">
                    <Trash2 className="w-4 h-4" />
                  </button>
                )}
              </div>
            </div>
          ))}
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
                <input type="number" value={discountAmount} onChange={(e) => setDiscountAmount(Number(e.target.value))} className="w-full h-9 px-2 border rounded-lg text-xs font-bold" />
              </div>
              <div>
                <label className="block text-[11px] font-bold mb-1">النولون</label>
                <input type="number" value={freightCharge} onChange={(e) => setFreightCharge(Number(e.target.value))} className="w-full h-9 px-2 border rounded-lg text-xs font-bold" />
              </div>
              <div>
                <label className="block text-[11px] font-bold mb-1">المدفوع</label>
                <input type="number" value={paidAmount} onChange={(e) => setPaidAmount(Number(e.target.value))} className="w-full h-9 px-2 border rounded-lg text-xs font-bold" />
              </div>
            </div>
          </div>

          <div className="bg-gray-50 p-4 rounded-xl border space-y-3 text-center">
            <div className="text-xs text-muted font-bold">الإجمالي الجديد بعد التعديل</div>
            <div className="text-2xl font-black text-brand">{formatCurrency(total)}</div>
            <Button type="submit" disabled={saving} className="w-full h-11">
              <Save className="w-4 h-4" />
              <span>{saving ? "جاري حفظ التعديلات..." : "اعتماد وحفظ تعديل الفاتورة"}</span>
            </Button>
          </div>
        </div>
      </form>
    </AppShell>
  );
}
