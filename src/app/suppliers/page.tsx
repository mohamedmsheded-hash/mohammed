"use client";

import React, { useEffect, useState } from "react";
import {
  Building2,
  PlusCircle,
  Search,
  Phone,
  FileText,
  X,
  ArrowLeftRight,
  Factory,
  Edit3,
} from "lucide-react";
import { AppShell } from "@/components/layout/app-shell";
import { StatCard } from "@/components/ui/stat-card";
import { Button } from "@/components/ui/button";
import { formatCurrency, formatDate } from "@/lib/utils";
import { createClient } from "@/lib/supabase/client";
import { saveSupplierAction, createSupplierTransactionAction } from "@/server/actions/masters";

interface SupplierRow {
  id: string;
  code: string;
  name_ar: string;
  supplier_type: string;
  phone: string;
  address?: string | null;
  current_balance: number;
  is_active: boolean;
}

export default function SuppliersPage() {
  const [suppliers, setSuppliers] = useState<SupplierRow[]>([]);
  const [warehouses, setWarehouses] = useState<any[]>([]);
  const [products, setProducts] = useState<any[]>([]);
  const [cashboxes, setCashboxes] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState("");

  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [formData, setFormData] = useState({ code: "", name_ar: "", supplier_type: "STEEL_MILL", phone: "", address: "" });

  // Two-Way Supplier Transaction Modal (Req #1)
  const [txModalSupplier, setTxModalSupplier] = useState<SupplierRow | null>(null);
  const [txType, setTxType] = useState<"SUPPLIER_RETURN" | "SCRAP_BARTER_OUT" | "ADVANCE_PAYMENT" | "BONUS_CREDIT">("SUPPLIER_RETURN");
  const [txWarehouseId, setTxWarehouseId] = useState("");
  const [txCashboxId, setTxCashboxId] = useState("");
  const [txProductId, setTxProductId] = useState("");
  const [txQty, setTxQty] = useState(1);
  const [txUnitPrice, setTxUnitPrice] = useState(0);
  const [txAmount, setTxAmount] = useState(0);
  const [txNotes, setTxNotes] = useState("");
  const [busy, setBusy] = useState(false);

  // Two-Way Statement
  const [statementSupplier, setStatementSupplier] = useState<SupplierRow | null>(null);
  const [statementRows, setStatementRows] = useState<any[]>([]);

  const loadData = async () => {
    setLoading(true);
    const supabase = createClient();
    const [{ data: sups }, { data: whs }, { data: prods }, { data: boxes }] = await Promise.all([
      supabase.from("suppliers").select("*").order("name_ar"),
      supabase.from("warehouses").select("id,name_ar,is_scrap_yard").eq("is_active", true),
      supabase.from("products").select("id,name_ar,base_unit_id,replacement_cost").eq("is_active", true),
      supabase.from("cashboxes").select("id,name_ar,type").eq("is_active", true),
    ]);

    setSuppliers((sups || []).map((s: any) => ({ ...s, current_balance: Number(s.current_balance || 0) })));
    setWarehouses(whs || []);
    setProducts(prods || []);
    setCashboxes(boxes || []);
    if (whs?.[0]) setTxWarehouseId(whs[0].id);
    if (boxes?.[0]) setTxCashboxId(boxes[0].id);
    if (prods?.[0]) {
      setTxProductId(prods[0].id);
      setTxUnitPrice(Number(prods[0].replacement_cost || 0));
    }
    setLoading(false);
  };

  useEffect(() => {
    void loadData();
  }, []);

  const handleSaveSupplier = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await saveSupplierAction({
        id: editingId || undefined,
        code: formData.code || `SUP-${Date.now().toString().slice(-4)}`,
        name_ar: formData.name_ar,
        supplier_type: formData.supplier_type,
        phone: formData.phone,
        address: formData.address || null,
        is_active: true,
      });
      setIsAddModalOpen(false);
      setEditingId(null);
      await loadData();
    } catch (err: any) {
      alert(err.message);
    }
  };

  const handleSubmitTwoWayTx = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!txModalSupplier) return;
    setBusy(true);
    try {
      const isGoodsOut = txType === "SUPPLIER_RETURN" || txType === "SCRAP_BARTER_OUT";
      const prod = products.find((p) => p.id === txProductId);

      await createSupplierTransactionAction({
        supplier_id: txModalSupplier.id,
        warehouse_id: isGoodsOut ? txWarehouseId : null,
        cashbox_id: txType === "ADVANCE_PAYMENT" ? txCashboxId : null,
        tx_type: txType,
        tx_date: new Date().toISOString().slice(0, 10),
        amount: isGoodsOut ? txQty * txUnitPrice : txAmount,
        notes: txNotes,
        lines: isGoodsOut && prod
          ? [{
              product_id: prod.id,
              product_name_snap: prod.name_ar,
              quantity: txQty,
              unit_id: prod.base_unit_id,
              unit_price: txUnitPrice,
            }]
          : [],
      });
      setTxModalSupplier(null);
      await loadData();
      alert("تم تسجيل حركة الاستقبال/التسوية مع المورد بنجاح!");
    } catch (err: any) {
      alert(err.message);
    } finally {
      setBusy(false);
    }
  };

  const handleOpenStatement = async (s: SupplierRow) => {
    setStatementSupplier(s);
    const supabase = createClient();
    const [{ data: grs }, { data: pays }, { data: txs }] = await Promise.all([
      supabase.from("goods_receipts").select("receipt_number, receipt_date, goods_receipt_lines(total_line_cost)").eq("supplier_id", s.id),
      supabase.from("payments").select("payment_number, payment_date, amount, payment_method, notes").eq("supplier_id", s.id),
      supabase.from("supplier_transactions").select("tx_number, tx_date, tx_type, total_amount, notes").eq("supplier_id", s.id),
    ]);

    const rows: any[] = [];
    (grs || []).forEach((g: any) => {
      const amt = (g.goods_receipt_lines || []).reduce((sum: number, l: any) => sum + Number(l.total_line_cost || 0), 0);
      rows.push({ date: g.receipt_date, desc: `توريد بضاعة للمخزن — إذن ${g.receipt_number}`, credit: amt, debit: 0 });
    });
    (pays || []).forEach((p: any) => {
      rows.push({ date: p.payment_date, desc: `سند صرف ${p.payment_number} (${p.payment_method})`, credit: 0, debit: Number(p.amount) });
    });
    (txs || []).forEach((t: any) => {
      const lbl =
        t.tx_type === "SUPPLIER_RETURN"
          ? "استقبال المورد مرتجع بضاعة"
          : t.tx_type === "SCRAP_BARTER_OUT"
          ? "استقبال المورد توالف/خردة مقايضة"
          : t.tx_type === "ADVANCE_PAYMENT"
          ? "دفعة مقدمة قبل التوريد"
          : "إشعار خصم/بونص من المورد";
      rows.push({ date: t.tx_date, desc: `${lbl} — ${t.tx_number} ${t.notes || ""}`, credit: 0, debit: Number(t.total_amount) });
    });

    rows.sort((a, b) => a.date.localeCompare(b.date));
    let bal = 0;
    setStatementRows(rows.map((r) => ({ ...r, balance: (bal += r.credit - r.debit) })));
  };

  const filtered = suppliers.filter((s) =>
    !searchTerm.trim() || s.name_ar.toLowerCase().includes(searchTerm.toLowerCase()) || s.phone.includes(searchTerm)
  );

  const totalPayable = suppliers.reduce((sum, s) => sum + Math.max(0, s.current_balance), 0);
  const totalPrepaid = suppliers.reduce((sum, s) => sum + Math.abs(Math.min(0, s.current_balance)), 0);

  return (
    <AppShell title="الموردون والمصانع (توريد واستقبال)" breadcrumb="الموردون">
      <div className="space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h1 className="text-xl md:text-2xl font-extrabold flex items-center gap-2">
              <Building2 className="w-6 h-6 text-brand" />
              <span>إدارة الموردين (توريد بضاعة + استقبال مرتجع/توالف)</span>
            </h1>
            <p className="text-xs text-muted mt-1">
              حسابات متبادلة مع المصانع: اللي يوردوه لينا واللي يستقبلوه مننا (مرتجع، خردة/فوارغ، دفعات مقدمة، بونص)
            </p>
          </div>
          <Button
            onClick={() => {
              setEditingId(null);
              setFormData({ code: `SUP-${(suppliers.length + 1).toString().padStart(3, "0")}`, name_ar: "", supplier_type: "STEEL_MILL", phone: "", address: "" });
              setIsAddModalOpen(true);
            }}
          >
            <PlusCircle className="w-4 h-4" />
            <span>إضافة مورد / مصنع</span>
          </Button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <StatCard title="إجمالي المستحق للموردين (علينا)" value={formatCurrency(totalPayable)} icon={<Factory className="w-5 h-5 text-brand" />} />
          <StatCard title="رصيد مدفوع مقدماً / مرتجع (لينا)" value={formatCurrency(totalPrepaid)} icon={<ArrowLeftRight className="w-5 h-5 text-emerald-600" />} />
          <StatCard title="عدد الموردين المسجلين" value={suppliers.length} icon={<Building2 className="w-5 h-5 text-blue-600" />} />
        </div>

        <div className="relative max-w-md">
          <Search className="w-4 h-4 text-muted absolute right-3 top-2.5" />
          <input
            type="text"
            placeholder="ابحث باسم المورد أو المصنع أو الهاتف..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="w-full h-9 pr-9 pl-3 bg-surface border border-border rounded-element text-xs outline-none focus:border-brand"
          />
        </div>

        <div className="bg-surface border border-border rounded-card overflow-x-auto shadow-card">
          <table className="w-full text-right text-xs">
            <thead className="bg-[#f8fafc] border-b border-border text-muted">
              <tr>
                <th className="p-3.5 font-extrabold">المورد / المصنع</th>
                <th className="p-3.5 font-extrabold">التصنيف</th>
                <th className="p-3.5 font-extrabold">الهاتف</th>
                <th className="p-3.5 font-extrabold">الصافي (علينا / لينا)</th>
                <th className="p-3.5 font-extrabold text-center">إجراءات</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/70">
              {loading ? (
                <tr><td colSpan={5} className="p-8 text-center text-muted">جاري تحميل الموردين...</td></tr>
              ) : filtered.map((s) => (
                <tr key={s.id} className="hover:bg-[#fafbfd]">
                  <td className="p-3.5 font-bold">
                    {s.name_ar}
                    <span className="block text-[10px] text-muted">{s.code}</span>
                  </td>
                  <td className="p-3.5">{s.supplier_type}</td>
                  <td className="p-3.5"><Phone className="w-3 h-3 inline ml-1 text-muted" />{s.phone}</td>
                  <td className="p-3.5 font-black">
                    {s.current_balance >= 0 ? (
                      <span className="text-rose-600">علينا: {formatCurrency(s.current_balance)}</span>
                    ) : (
                      <span className="text-emerald-700">لينا عنده: {formatCurrency(Math.abs(s.current_balance))}</span>
                    )}
                  </td>
                  <td className="p-3.5">
                    <div className="flex items-center justify-center gap-1.5">
                      <Button size="sm" variant="default" onClick={() => setTxModalSupplier(s)}>
                        <ArrowLeftRight className="w-3.5 h-3.5" />
                        <span>استقبال / مرتجع / دفعة</span>
                      </Button>
                      <Button size="sm" variant="soft" onClick={() => handleOpenStatement(s)}>
                        <FileText className="w-3.5 h-3.5" />
                        <span>كشف حساب</span>
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          setEditingId(s.id);
                          setFormData({ code: s.code, name_ar: s.name_ar, supplier_type: s.supplier_type, phone: s.phone, address: s.address || "" });
                          setIsAddModalOpen(true);
                        }}
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                      </Button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Add/Edit Supplier */}
      {isAddModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <form onSubmit={handleSaveSupplier} className="bg-white rounded-2xl p-6 max-w-md w-full space-y-3 text-xs">
            <h3 className="font-extrabold text-base">{editingId ? "تعديل مورد" : "إضافة مورد جديد"}</h3>
            <div>
              <label className="block font-bold mb-1">اسم المورد / المصنع *</label>
              <input required value={formData.name_ar} onChange={(e) => setFormData({ ...formData, name_ar: e.target.value })} className="w-full h-9 px-3 border rounded-lg" />
            </div>
            <div>
              <label className="block font-bold mb-1">التصنيف</label>
              <select value={formData.supplier_type} onChange={(e) => setFormData({ ...formData, supplier_type: e.target.value })} className="w-full h-9 px-3 border rounded-lg font-bold">
                <option value="STEEL_MILL">مصنع حديد تسليح</option>
                <option value="CEMENT_FACTORY">مصنع أسمنت</option>
                <option value="QUARRY">محاجر رمل وزلط</option>
                <option value="BRICK_FACTORY">مصنع طوب</option>
                <option value="GENERAL">مورد عام</option>
              </select>
            </div>
            <div>
              <label className="block font-bold mb-1">الهاتف *</label>
              <input required value={formData.phone} onChange={(e) => setFormData({ ...formData, phone: e.target.value })} className="w-full h-9 px-3 border rounded-lg" />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="outline" onClick={() => setIsAddModalOpen(false)}>إلغاء</Button>
              <Button type="submit">حفظ</Button>
            </div>
          </form>
        </div>
      )}

      {/* Two-Way Supplier Modal */}
      {txModalSupplier && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <form onSubmit={handleSubmitTwoWayTx} className="bg-white rounded-2xl p-6 max-w-lg w-full space-y-4 text-xs shadow-2xl">
            <div className="flex justify-between items-center border-b pb-2">
              <h3 className="font-extrabold text-base">تسجيل حركة متبادلة مع: {txModalSupplier.name_ar}</h3>
              <button type="button" onClick={() => setTxModalSupplier(null)}><X className="w-5 h-5" /></button>
            </div>
            <div>
              <label className="block font-bold mb-1">نوع الحركة (استقبال المورد أو تسوية)</label>
              <select value={txType} onChange={(e) => setTxType(e.target.value as any)} className="w-full h-10 px-3 border rounded-lg font-bold">
                <option value="SUPPLIER_RETURN">المورد يستقبل مننا مرتجع بضاعة (يخرج من المخزن ويخصم من حسابه)</option>
                <option value="SCRAP_BARTER_OUT">المورد يستقبل مننا خردة / توالف / فوارغ مقايضة</option>
                <option value="ADVANCE_PAYMENT">دفعة مقدمة نقدية/بنكية للمورد قبل التوريد</option>
                <option value="BONUS_CREDIT">بونص / خصم كميات إضافي من المورد (إشعار دائن)</option>
              </select>
            </div>

            {txType === "SUPPLIER_RETURN" || txType === "SCRAP_BARTER_OUT" ? (
              <div className="grid grid-cols-2 gap-3 p-3 bg-gray-50 rounded-xl border">
                <div className="col-span-2">
                  <label className="block font-bold mb-1">المخزن الصادر منه</label>
                  <select value={txWarehouseId} onChange={(e) => setTxWarehouseId(e.target.value)} className="w-full h-9 px-2 bg-white border rounded-lg font-bold">
                    {warehouses.map((w) => <option key={w.id} value={w.id}>{w.name_ar}</option>)}
                  </select>
                </div>
                <div className="col-span-2">
                  <label className="block font-bold mb-1">الصنف المرتجع / الخردة</label>
                  <select value={txProductId} onChange={(e) => {
                    setTxProductId(e.target.value);
                    const p = products.find((x) => x.id === e.target.value);
                    if (p) setTxUnitPrice(Number(p.replacement_cost || 0));
                  }} className="w-full h-9 px-2 bg-white border rounded-lg font-bold">
                    {products.map((p) => <option key={p.id} value={p.id}>{p.name_ar}</option>)}
                  </select>
                </div>
                <div>
                  <label className="block font-bold mb-1">الكمية الخارجة</label>
                  <input type="number" step="0.001" required value={txQty} onChange={(e) => setTxQty(Number(e.target.value))} className="w-full h-9 px-2 bg-white border rounded-lg font-bold" />
                </div>
                <div>
                  <label className="block font-bold mb-1">سعر الوحدة المتفق عليه</label>
                  <input type="number" step="0.01" required value={txUnitPrice} onChange={(e) => setTxUnitPrice(Number(e.target.value))} className="w-full h-9 px-2 bg-white border rounded-lg font-bold" />
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-3 p-3 bg-gray-50 rounded-xl border">
                {txType === "ADVANCE_PAYMENT" && (
                  <div>
                    <label className="block font-bold mb-1">الخزينة / البنك الصادر منه الدفعة المقدمة</label>
                    <select value={txCashboxId} onChange={(e) => setTxCashboxId(e.target.value)} className="w-full h-9 px-2 bg-white border rounded-lg font-bold">
                      {cashboxes.map((c) => <option key={c.id} value={c.id}>{c.name_ar}</option>)}
                    </select>
                  </div>
                )}
                <div>
                  <label className="block font-bold mb-1">المبلغ (ج.م)</label>
                  <input type="number" step="0.01" required value={txAmount} onChange={(e) => setTxAmount(Number(e.target.value))} className="w-full h-9 px-2 bg-white border rounded-lg font-extrabold" />
                </div>
              </div>
            )}

            <div>
              <label className="block font-bold mb-1">البيان والملاحظات</label>
              <input type="text" value={txNotes} onChange={(e) => setTxNotes(e.target.value)} placeholder="مثال: رد شكائر مقطوعة أو بونص شهر 11" className="w-full h-9 px-3 border rounded-lg" />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="outline" onClick={() => setTxModalSupplier(null)}>إلغاء</Button>
              <Button type="submit" disabled={busy}>{busy ? "جاري التنفيذ..." : "تأكيد وترحيل الحركة"}</Button>
            </div>
          </form>
        </div>
      )}

      {/* Statement */}
      {statementSupplier && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl p-6 max-w-3xl w-full max-h-[85vh] overflow-y-auto space-y-4">
            <div className="flex justify-between items-center border-b pb-2">
              <h3 className="font-extrabold text-base">كشف الحساب المتبادل — {statementSupplier.name_ar}</h3>
              <button onClick={() => setStatementSupplier(null)}><X className="w-5 h-5" /></button>
            </div>
            <table className="w-full text-right text-xs border">
              <thead className="bg-gray-100">
                <tr>
                  <th className="p-2">التاريخ</th>
                  <th className="p-2">البيان (توريد / استقبال)</th>
                  <th className="p-2 text-center">ورد لينا (دائن)</th>
                  <th className="p-2 text-center">سددنا / استقبل مننا (مدين)</th>
                  <th className="p-2 text-left">الرصيد الصافي</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {statementRows.map((r, i) => (
                  <tr key={i}>
                    <td className="p-2">{formatDate(r.date)}</td>
                    <td className="p-2 font-bold">{r.desc}</td>
                    <td className="p-2 text-center text-rose-600 font-bold">{r.credit > 0 ? formatCurrency(r.credit) : "-"}</td>
                    <td className="p-2 text-center text-emerald-700 font-bold">{r.debit > 0 ? formatCurrency(r.debit) : "-"}</td>
                    <td className="p-2 text-left font-black">{formatCurrency(r.balance)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </AppShell>
  );
}
