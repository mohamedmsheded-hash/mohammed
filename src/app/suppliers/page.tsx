"use client";

import React, { useEffect, useRef, useState } from "react";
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
  Trash2,
} from "lucide-react";
import { AppShell } from "@/components/layout/app-shell";
import { StatCard } from "@/components/ui/stat-card";
import { Button } from "@/components/ui/button";
import { NumericInput } from "@/components/ui/numeric-input";
import { formatCurrency, formatDate, roundMoney } from "@/lib/utils";
import { createClient } from "@/lib/supabase/client";
import { useInstantQuery } from "@/lib/cache/use-instant-query";
import { saveSupplierAction, createSupplierTransactionAction, deleteSupplierAction, cancelSupplierTransactionAction } from "@/server/actions/masters";

const SUPPLIER_TYPE_LABELS: Record<string, string> = {
  STEEL_MILL: "مصنع حديد تسليح",
  CEMENT_FACTORY: "مصنع أسمنت",
  QUARRY: "محاجر رمل وزلط",
  BRICK_FACTORY: "مصنع طوب",
  GENERAL: "مورد عام",
};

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

interface SuppliersPageData {
  suppliers: SupplierRow[];
  warehouses: any[];
  products: any[];
  cashboxes: any[];
  isAccountOwner: boolean;
  transactions: any[];
}

export default function SuppliersPage() {
  const [searchTerm, setSearchTerm] = useState("");
  const [savingSupplier, setSavingSupplier] = useState(false);
  const [deletingSupplierId, setDeletingSupplierId] = useState<string | null>(null);

  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [formData, setFormData] = useState({ code: "", name_ar: "", supplier_type: "STEEL_MILL", phone: "", address: "" });
  const [addingSupplierType, setAddingSupplierType] = useState(false);
  const [customSupplierType, setCustomSupplierType] = useState("");
  const supplierSaveLock = useRef(false);

  // Two-Way Supplier Transaction Modal (Req #1)
  const [txModalSupplier, setTxModalSupplier] = useState<SupplierRow | null>(null);
  const [txType, setTxType] = useState<"SUPPLIER_RETURN" | "SCRAP_BARTER_OUT" | "ADVANCE_PAYMENT" | "BONUS_CREDIT" | "SUPPLIER_REFUND">("SUPPLIER_RETURN");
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
  const [statementAllRows, setStatementAllRows] = useState<any[]>([]);
  const [statementOpening, setStatementOpening] = useState(0);
  const [statementCreditTotal, setStatementCreditTotal] = useState(0);
  const [statementDebitTotal, setStatementDebitTotal] = useState(0);
  const [statementFrom, setStatementFrom] = useState("");
  const [statementTo, setStatementTo] = useState("");
  const [cancelTransaction, setCancelTransaction] = useState<any | null>(null);
  const [cancelTransactionReason, setCancelTransactionReason] = useState("");
  const [txFilter, setTxFilter] = useState<"ALL" | "RETURNS" | "CREDITS" | "CASH">("ALL");
  const [feedbackBanner, setFeedbackBanner] = useState<{ type: "success" | "error"; message: string } | null>(null);

  const { data, loading, refresh: refreshData, mutate } = useInstantQuery<SuppliersPageData>({
    key: "page:suppliers",
    tables: ["suppliers", "warehouses", "products", "cashboxes", "goods_receipts", "payments", "supplier_transactions"],
    shouldRefresh: () => !isAddModalOpen && !txModalSupplier && !statementSupplier && !busy,
    initialData: { suppliers: [], warehouses: [], products: [], cashboxes: [], isAccountOwner: false, transactions: [] },
    fetcher: async () => {
      const supabase = createClient();
      const { data: { user } } = await supabase.auth.getUser();
      let owner = false;
      if (user) {
        const { data: profile } = await supabase.from("profiles").select("role_code").eq("id", user.id).maybeSingle();
        owner = profile?.role_code === "ADMIN";
      }
      const [{ data: sups }, { data: whs }, { data: prods }, { data: boxes }, { data: transactions }] = await Promise.all([
        supabase.from("suppliers").select("*").order("name_ar").limit(500),
        supabase.from("warehouses").select("id,name_ar,is_scrap_yard").eq("is_active", true),
        supabase.from("products").select("id,name_ar,base_unit_id,replacement_cost").eq("is_active", true),
        supabase.from("cashboxes").select("id,name_ar,type,current_balance").eq("is_active", true).order("current_balance", { ascending: false }),
        supabase.from("supplier_transactions").select("*, supplier_transaction_lines(*)").order("tx_date", { ascending: false }).limit(500),
      ]);

      return {
        isAccountOwner: owner,
        suppliers: (sups || []).map((s: any) => ({ ...s, current_balance: Number(s.current_balance || 0) })),
        warehouses: whs || [],
        products: prods || [],
        cashboxes: boxes || [],
        transactions: transactions || [],
      };
    },
  });

  const { suppliers, warehouses, products, cashboxes, isAccountOwner, transactions } = data;

  useEffect(() => {
    if (warehouses[0] && !txWarehouseId) setTxWarehouseId(warehouses[0].id);
    if (cashboxes[0] && !txCashboxId) {
      const positiveBox = cashboxes.find((c) => Number(c.current_balance || 0) > 0);
      setTxCashboxId((positiveBox || cashboxes[0]).id);
    }
    if (products[0] && !txProductId) {
      setTxProductId(products[0].id);
      setTxUnitPrice(roundMoney(products[0].replacement_cost));
    }
  }, [warehouses, cashboxes, products, txWarehouseId, txCashboxId, txProductId]);

  const loadData = async (silent = true) => refreshData(silent);

  const handleSaveSupplier = async (e: React.FormEvent) => {
    e.preventDefault();
    if (supplierSaveLock.current) return;
    const supplierType = addingSupplierType ? customSupplierType.trim() : formData.supplier_type;
    if (supplierType.length < 2) {
      alert("يرجى اختيار تصنيف أو إدخال تصنيف جديد");
      return;
    }
    supplierSaveLock.current = true;
    setSavingSupplier(true);
    const targetId = editingId;
    const draft = { ...formData };
    const optimisticRow: SupplierRow = {
      id: targetId || `temp-${Date.now()}`,
      code: targetId ? draft.code : "جديد",
      name_ar: draft.name_ar,
      supplier_type: supplierType,
      phone: draft.phone,
      address: draft.address || null,
      current_balance: targetId ? suppliers.find((s) => s.id === targetId)?.current_balance ?? 0 : 0,
      is_active: true,
    };

    try {
      const supRes = await saveSupplierAction({
        id: targetId || undefined,
        code: targetId ? draft.code : undefined,
        name_ar: draft.name_ar,
        supplier_type: supplierType,
        phone: draft.phone,
        address: draft.address || null,
        is_active: true,
      });
      if (!supRes.success) {
        alert(supRes.message);
        return;
      }
      setIsAddModalOpen(false);
      setEditingId(null);
      setAddingSupplierType(false);
      setCustomSupplierType("");
      mutate((prev) => ({
        ...prev,
        suppliers: targetId
          ? prev.suppliers.map((s) => (s.id === targetId ? { ...s, ...optimisticRow } : s))
          : [optimisticRow, ...prev.suppliers],
      }));
      void loadData(true);
    } catch (err: any) {
      void loadData(true);
      alert(err?.message || "تعذر حفظ بيانات المورد.");
    } finally {
      supplierSaveLock.current = false;
      setSavingSupplier(false);
    }
  };

  const handleDeleteSupplier = async (supplier: SupplierRow) => {
    if (!window.confirm(`هل تريد حذف المورد «${supplier.name_ar}»؟ إذا كانت له حركات مالية فسيتم أرشفته للحفاظ على السجلات.`)) return;
    setDeletingSupplierId(supplier.id);
    mutate((prev) => ({
      ...prev,
      suppliers: prev.suppliers.filter((s) => s.id !== supplier.id),
    }));
    try {
      const result = await deleteSupplierAction(supplier.id);
      if (!result.success) {
        void loadData(true);
        alert(result.error);
        return;
      }
      void loadData(true);
      alert(result.archived ? "تمت أرشفة المورد لوجود سجلات مرتبطة به" : "تم حذف المورد");
    } catch (err: any) {
      void loadData(true);
      alert(err.message);
    } finally {
      setDeletingSupplierId(null);
    }
  };

  const handleSubmitTwoWayTx = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!txModalSupplier) return;
    if (txType === "ADVANCE_PAYMENT") {
      const chosenBox = cashboxes.find((c) => c.id === txCashboxId);
      const avail = Number(chosenBox?.current_balance || 0);
      if (!chosenBox || avail <= 0 || txAmount > avail) {
        alert(`رصيد "${chosenBox?.name_ar || "الخزينة"}" المتاح (${formatCurrency(avail)}) لا يكفي لصرف الدفعة المقدمة (${formatCurrency(txAmount)}).`);
        return;
      }
    }
    setBusy(true);
    try {
      const isGoodsOut = txType === "SUPPLIER_RETURN" || txType === "SCRAP_BARTER_OUT";
      const prod = products.find((p) => p.id === txProductId);

      const txRes = await createSupplierTransactionAction({
        supplier_id: txModalSupplier.id,
        warehouse_id: isGoodsOut ? txWarehouseId : null,
        cashbox_id: (txType === "ADVANCE_PAYMENT" || txType === "SUPPLIER_REFUND") ? txCashboxId : null,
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
      if (!txRes.success) {
        alert(txRes.message);
        return;
      }
      setTxModalSupplier(null);
      setTxNotes("");
      setTxAmount(0);
      await loadData();
      const msg = txRes.message || "تم تسجيل حركة الاستقبال/التسوية مع المورد بنجاح!";
      setFeedbackBanner({ type: "success", message: msg });
      alert(msg);
    } catch (err: any) {
      alert(err.message);
    } finally {
      setBusy(false);
    }
  };

  const handleCancelTransaction = async () => {
    if (!cancelTransaction) return;
    if (cancelTransactionReason.trim().length < 3) {
      alert("اكتب سبب إلغاء حركة المورد قبل المتابعة");
      return;
    }
    setBusy(true);
    try {
      const cancelRes = await cancelSupplierTransactionAction(cancelTransaction.id, cancelTransactionReason);
      if (!cancelRes.success) {
        alert(cancelRes.message);
        return;
      }
      setCancelTransaction(null);
      setCancelTransactionReason("");
      await loadData();
      const msg = cancelRes.message || "تم إلغاء حركة المورد وعكس أثرها على الرصيد بنجاح.";
      setFeedbackBanner({ type: "success", message: msg });
      alert(msg);
    } catch (error) {
      alert(error instanceof Error ? error.message : "تعذر إلغاء حركة المورد");
    } finally {
      setBusy(false);
    }
  };

  const handleOpenStatement = async (s: SupplierRow) => {
    setStatementSupplier(s);
    setStatementFrom("");
    setStatementTo("");
    const safeNum = (val: unknown) => {
      const n = Number(val ?? 0);
      return Number.isFinite(n) ? n : 0;
    };
    const supabase = createClient();
    const [grRes, payRes, txRes] = await Promise.all([
      supabase.from("goods_receipts").select("receipt_number, receipt_date, created_at, status, goods_receipt_lines(total_line_cost)").eq("supplier_id", s.id),
      supabase.from("payments").select("payment_number, payment_date, created_at, amount, payment_method, direction, notes").eq("supplier_id", s.id),
      supabase.from("supplier_transactions").select("tx_number, tx_date, created_at, tx_type, total_amount, notes, status").eq("supplier_id", s.id),
    ]);

    if (grRes.error || payRes.error || txRes.error) {
      alert("تعذر تحميل بعض بنود كشف الحساب. تأكد من الاتصال وصلاحيات العرض.");
    }

    const rows: Array<{ date: string; sortTs: string; desc: string; credit: number; debit: number }> = [];
    (grRes.data || []).forEach((g: any) => {
      if (g.status === "CANCELLED") return;
      const amt = (g.goods_receipt_lines || []).reduce((sum: number, l: any) => sum + safeNum(l.total_line_cost), 0);
      rows.push({
        date: g.receipt_date || "",
        sortTs: g.created_at || g.receipt_date || "",
        desc: `توريد بضاعة للمخزن — إذن ${g.receipt_number}`,
        credit: amt,
        debit: 0,
      });
    });
    (payRes.data || []).forEach((p: any) => {
      const amt = safeNum(p.amount);
      if (p.direction === "REFUND") {
        rows.push({
          date: p.payment_date || "",
          sortTs: p.created_at || p.payment_date || "",
          desc: `استرداد نقدي/بنكي من المورد — سند ${p.payment_number} (${p.payment_method || "CASH"}) ${p.notes ? `- ${p.notes}` : ""}`,
          credit: amt,
          debit: 0,
        });
      } else {
        rows.push({
          date: p.payment_date || "",
          sortTs: p.created_at || p.payment_date || "",
          desc: `سند صرف للمورد ${p.payment_number} (${p.payment_method || "CASH"}) ${p.notes ? `- ${p.notes}` : ""}`,
          credit: 0,
          debit: amt,
        });
      }
    });
    (txRes.data || []).forEach((t: any) => {
      if (t.status === "CANCELLED") return;
      const amt = safeNum(t.total_amount);
      if (t.tx_type === "SUPPLIER_REFUND") {
        rows.push({
          date: t.tx_date || "",
          sortTs: t.created_at || t.tx_date || "",
          desc: `استرداد مبلغ من المورد — ${t.tx_number} ${t.notes || ""}`,
          credit: amt,
          debit: 0,
        });
        return;
      }
      const lbl =
        t.tx_type === "SUPPLIER_RETURN"
          ? "استقبال المورد مرتجع بضاعة"
          : t.tx_type === "SCRAP_BARTER_OUT"
          ? "استقبال المورد توالف/خردة مقايضة"
          : t.tx_type === "ADVANCE_PAYMENT"
          ? "دفعة مقدمة للمورد"
          : "إشعار خصم/بونص من المورد";
      rows.push({
        date: t.tx_date || "",
        sortTs: t.created_at || t.tx_date || "",
        desc: `${lbl} — ${t.tx_number} ${t.notes || ""}`,
        credit: 0,
        debit: amt,
      });
    });

    rows.sort((a, b) => a.date.localeCompare(b.date) || a.sortTs.localeCompare(b.sortTs));
    const netDocs = rows.reduce((sum, r) => sum + r.credit - r.debit, 0);
    const openingBalance = Math.round((safeNum(s.current_balance) - netDocs) * 100) / 100;
    let runningBalance = openingBalance;
    const rowsWithBalance = rows.map((row) => {
      runningBalance = Math.round((runningBalance + row.credit - row.debit) * 100) / 100;
      return { ...row, balance: runningBalance };
    });
    setStatementAllRows(rowsWithBalance);
    setStatementRows(rowsWithBalance);
    setStatementOpening(openingBalance);
    setStatementCreditTotal(rowsWithBalance.reduce((sum, row) => sum + row.credit, 0));
    setStatementDebitTotal(rowsWithBalance.reduce((sum, row) => sum + row.debit, 0));
  };

  const applyStatementRange = (from: string, to: string) => {
    const filteredRows = statementAllRows.filter((row) => (!from || row.date >= from) && (!to || row.date <= to));
    const opening = from
      ? statementAllRows.filter((row) => row.date < from).reduce((sum, row) => sum + row.credit - row.debit, 0)
      : 0;
    let balance = opening;
    setStatementOpening(opening);
    setStatementCreditTotal(filteredRows.reduce((sum, row) => sum + row.credit, 0));
    setStatementDebitTotal(filteredRows.reduce((sum, row) => sum + row.debit, 0));
    setStatementRows(filteredRows.map((row) => ({ ...row, balance: (balance += row.credit - row.debit) })));
  };

  const activeSuppliers = suppliers.filter((s) => s.is_active);
  const supplierTypes = Array.from(new Set([
    ...Object.keys(SUPPLIER_TYPE_LABELS),
    ...suppliers.map((supplier) => supplier.supplier_type).filter(Boolean),
  ]));
  const filtered = activeSuppliers.filter((s) =>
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
              setFormData({ code: "", name_ar: "", supplier_type: "STEEL_MILL", phone: "", address: "" });
              setAddingSupplierType(false);
              setCustomSupplierType("");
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
          <StatCard title="عدد الموردين المسجلين" value={activeSuppliers.length} icon={<Building2 className="w-5 h-5 text-blue-600" />} />
        </div>

        {feedbackBanner && (
          <div
            role={feedbackBanner.type === "error" ? "alert" : "status"}
            className={`rounded-card border px-4 py-3 text-xs font-bold flex items-center justify-between gap-2 ${
              feedbackBanner.type === "error"
                ? "border-rose-200 bg-rose-50 text-rose-800"
                : "border-emerald-200 bg-emerald-50 text-emerald-800"
            }`}
          >
            <span>{feedbackBanner.message}</span>
            <button type="button" onClick={() => setFeedbackBanner(null)} aria-label="إغلاق الرسالة"><X className="w-4 h-4" /></button>
          </div>
        )}

        <section className="rounded-card border border-border bg-surface p-4 shadow-card">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-extrabold">سجل حركات الموردين (المرتجعات، الإشعارات الدائنة والبونص، الدفعات)</h2>
              <p className="text-[11px] text-muted mt-0.5">جميع الحركات مع إمكانية مراجعة السبب أو إلغاء الحركة وعكس الرصيد</p>
            </div>
            <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-bold">
              {([
                ["ALL", `الكل (${transactions.length})`],
                ["CREDITS", `إشعارات وبونص (${transactions.filter((tx: any) => tx.tx_type === "BONUS_CREDIT").length})`],
                ["RETURNS", `مرتجعات وتوالف (${transactions.filter((tx: any) => ["SUPPLIER_RETURN", "SCRAP_BARTER_OUT"].includes(tx.tx_type)).length})`],
                ["CASH", `دفعات واستردادات (${transactions.filter((tx: any) => ["ADVANCE_PAYMENT", "SUPPLIER_REFUND"].includes(tx.tx_type)).length})`],
              ] as const).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setTxFilter(key)}
                  className={`rounded-lg border px-2.5 py-1 ${txFilter === key ? "border-brand bg-brand text-white" : "border-border bg-[#f8fafc] text-muted hover:text-foreground"}`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
          <div className="mt-3 overflow-x-auto">
            {(() => {
              const txTypeLabel = (t: string) =>
                t === "SUPPLIER_RETURN"
                  ? "مرتجع بضاعة"
                  : t === "SCRAP_BARTER_OUT"
                  ? "توالف/خردة"
                  : t === "BONUS_CREDIT"
                  ? "إشعار دائن / بونص"
                  : t === "ADVANCE_PAYMENT"
                  ? "دفعة مقدمة"
                  : "استرداد من المورد";
              const visibleTxs = transactions.filter((tx: any) => {
                if (txFilter === "CREDITS") return tx.tx_type === "BONUS_CREDIT";
                if (txFilter === "RETURNS") return ["SUPPLIER_RETURN", "SCRAP_BARTER_OUT"].includes(tx.tx_type);
                if (txFilter === "CASH") return ["ADVANCE_PAYMENT", "SUPPLIER_REFUND"].includes(tx.tx_type);
                return true;
              });
              return (
                <table className="w-full text-right text-xs">
                  <thead className="border-b border-border bg-[#f8fafc] text-muted">
                    <tr>
                      <th className="p-2">رقم الحركة</th>
                      <th className="p-2">المورد</th>
                      <th className="p-2">النوع</th>
                      <th className="p-2">التاريخ</th>
                      <th className="p-2">البيان / السبب</th>
                      <th className="p-2">المبلغ</th>
                      <th className="p-2">الحالة</th>
                      <th className="p-2">إجراء</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {visibleTxs.map((tx: any) => (
                      <tr key={tx.id}>
                        <td className="p-2 font-mono">{tx.tx_number}</td>
                        <td className="p-2 font-bold">{suppliers.find((supplier) => supplier.id === tx.supplier_id)?.name_ar || "مورد"}</td>
                        <td className="p-2 font-semibold">{txTypeLabel(tx.tx_type)}</td>
                        <td className="p-2">{formatDate(tx.tx_date)}</td>
                        <td className="p-2 text-muted max-w-xs truncate" title={tx.notes || ""}>{tx.notes || "-"}</td>
                        <td className="p-2 font-black">{formatCurrency(Number(tx.total_amount || 0))}</td>
                        <td className="p-2"><span className={tx.status === "CANCELLED" ? "text-rose-700 font-bold" : "text-emerald-700 font-bold"}>{tx.status === "CANCELLED" ? "ملغاة" : "نشطة"}</span></td>
                        <td className="p-2">{tx.status !== "CANCELLED" && <Button size="sm" variant="outline" onClick={() => { setCancelTransaction(tx); setCancelTransactionReason(""); }}>إلغاء الحركة</Button>}</td>
                      </tr>
                    ))}
                    {visibleTxs.length === 0 && (
                      <tr><td colSpan={8} className="p-6 text-center text-muted">لا توجد حركات موردين مطابقة في هذا التصنيف</td></tr>
                    )}
                  </tbody>
                </table>
              );
            })()}
          </div>
        </section>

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

        <div className="space-y-3 md:hidden">
          {loading ? (
            <p className="rounded-card border border-border bg-surface p-8 text-center text-muted">جاري تحميل الموردين...</p>
          ) : filtered.length === 0 ? (
            <p className="rounded-card border border-border bg-surface p-8 text-center text-muted">لا يوجد موردون مطابقون للبحث</p>
          ) : filtered.map((supplier) => (
            <article key={supplier.id} className="min-w-0 rounded-card border border-border bg-surface p-4 shadow-card">
              <h3 className="break-words text-sm font-extrabold text-foreground">{supplier.name_ar}</h3>
              <p className="mt-1 break-words text-[11px] text-muted">{supplier.code} · {SUPPLIER_TYPE_LABELS[supplier.supplier_type] || supplier.supplier_type}</p>
              <dl className="mt-3 grid grid-cols-1 gap-2 border-t border-border pt-3 text-xs">
                <div>
                  <dt className="text-[10px] text-muted">الهاتف</dt>
                  <dd className="mt-0.5 break-words font-semibold">{supplier.phone}</dd>
                </div>
                <div>
                  <dt className="text-[10px] text-muted">الرصيد</dt>
                  <dd className={`mt-0.5 break-words font-extrabold ${supplier.current_balance >= 0 ? "text-rose-600" : "text-emerald-700"}`}>
                    {supplier.current_balance >= 0 ? `علينا: ${formatCurrency(supplier.current_balance)}` : `لينا عنده: ${formatCurrency(Math.abs(supplier.current_balance))}`}
                  </dd>
                </div>
              </dl>
              <div className="mt-4 grid grid-cols-2 gap-2 border-t border-border pt-3">
                <Button size="sm" variant="default" className="w-full" onClick={() => setTxModalSupplier(supplier)} aria-label={`استقبال أو مرتجع أو دفعة للمورد ${supplier.name_ar}`}>
                  <ArrowLeftRight className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>حركة مورد</span>
                </Button>
                <Button size="sm" variant="soft" className="w-full" onClick={() => handleOpenStatement(supplier)} aria-label={`كشف حساب المورد ${supplier.name_ar}`}>
                  <FileText className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>كشف حساب</span>
                </Button>
                <Button size="sm" variant="outline" className="w-full" onClick={() => {
                  setEditingId(supplier.id);
                  setFormData({ code: supplier.code, name_ar: supplier.name_ar, supplier_type: supplier.supplier_type, phone: supplier.phone, address: supplier.address || "" });
                  setIsAddModalOpen(true);
                }} aria-label={`تعديل المورد ${supplier.name_ar}`}>
                  <Edit3 className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>تعديل</span>
                </Button>
                {isAccountOwner && <Button size="sm" variant="outline" className="w-full" disabled={deletingSupplierId === supplier.id} onClick={() => void handleDeleteSupplier(supplier)} aria-label={`حذف المورد ${supplier.name_ar}`}>
                  <Trash2 className="w-3.5 h-3.5 text-rose-600" aria-hidden="true" />
                  <span>حذف</span>
                </Button>}
              </div>
            </article>
          ))}
        </div>

        <div className="hidden rounded-card border border-border bg-surface shadow-card md:block md:overflow-x-auto">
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
                  <td className="p-3.5">{SUPPLIER_TYPE_LABELS[s.supplier_type] || s.supplier_type}</td>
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
                      {isAccountOwner && (
                        <Button
                          size="sm"
                          variant="outline"
                          title="حذف المورد"
                          disabled={deletingSupplierId === s.id}
                          onClick={() => void handleDeleteSupplier(s)}
                        >
                          <Trash2 className="w-3.5 h-3.5 text-rose-600" />
                        </Button>
                      )}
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
              <select
                value={addingSupplierType ? "__new__" : formData.supplier_type}
                onChange={(e) => {
                  if (e.target.value === "__new__") {
                    setAddingSupplierType(true);
                    setCustomSupplierType("");
                  } else {
                    setAddingSupplierType(false);
                    setFormData({ ...formData, supplier_type: e.target.value });
                  }
                }}
                className="w-full h-9 px-3 border rounded-lg font-bold"
              >
                {supplierTypes.map((type) => (
                  <option key={type} value={type}>{SUPPLIER_TYPE_LABELS[type] || type}</option>
                ))}
                <option value="__new__">+ إضافة تصنيف جديد</option>
              </select>
              {addingSupplierType && (
                <input
                  required
                  minLength={2}
                  maxLength={50}
                  value={customSupplierType}
                  onChange={(e) => setCustomSupplierType(e.target.value)}
                  placeholder="اكتب اسم التصنيف الجديد"
                  className="w-full h-9 px-3 mt-2 border rounded-lg"
                />
              )}
            </div>
            <div>
              <label className="block font-bold mb-1">الهاتف *</label>
              <input required value={formData.phone} onChange={(e) => setFormData({ ...formData, phone: e.target.value })} className="w-full h-9 px-3 border rounded-lg" />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="outline" disabled={savingSupplier} onClick={() => setIsAddModalOpen(false)}>إلغاء</Button>
              <Button type="submit" disabled={savingSupplier}>{savingSupplier ? "جاري الحفظ..." : "حفظ"}</Button>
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
                <option value="ADVANCE_PAYMENT">دفعة مقدمة نقدية/بنكية للمورد قبل التوريد (صرف من الخزينة)</option>
                <option value="SUPPLIER_REFUND">استرداد مبلغ نقدي/بنكي من المورد (توريد للخزينة/البنك)</option>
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
                    if (p) setTxUnitPrice(roundMoney(p.replacement_cost));
                  }} className="w-full h-9 px-2 bg-white border rounded-lg font-bold">
                    {products.map((p) => <option key={p.id} value={p.id}>{p.name_ar}</option>)}
                  </select>
                </div>
                <div>
                  <label className="block font-bold mb-1">الكمية الخارجة</label>
                  <NumericInput step="0.001" required value={txQty} onChange={(e) => setTxQty(Number(e.target.value))} className="w-full h-9 px-2 bg-white border rounded-lg font-bold" />
                </div>
                <div>
                  <label className="block font-bold mb-1">سعر الوحدة المتفق عليه</label>
                  <NumericInput step="0.01" required value={roundMoney(txUnitPrice)} onChange={(e) => setTxUnitPrice(roundMoney(e.target.value))} className="w-full h-9 px-2 bg-white border rounded-lg font-bold" />
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-3 p-3 bg-gray-50 rounded-xl border">
                {(txType === "ADVANCE_PAYMENT" || txType === "SUPPLIER_REFUND") && (
                  <div>
                    <label className="block font-bold mb-1">
                      {txType === "SUPPLIER_REFUND" ? "الخزينة / البنك المستلم للمبلغ *" : "الخزينة / البنك الصادر منه الدفعة المقدمة *"}
                    </label>
                    <select value={txCashboxId} onChange={(e) => setTxCashboxId(e.target.value)} className="w-full h-9 px-2 bg-white border rounded-lg font-bold">
                      {cashboxes.map((c) => {
                        const bal = Number(c.current_balance || 0);
                        const disabled = txType === "ADVANCE_PAYMENT" && bal <= 0;
                        return (
                          <option key={c.id} value={c.id} disabled={disabled}>
                            {c.name_ar} (الرصيد: {formatCurrency(bal)}){disabled ? " — غير متاح للصرف" : ""}
                          </option>
                        );
                      })}
                    </select>
                    {txType === "ADVANCE_PAYMENT" && (() => {
                      const sel = cashboxes.find((c) => c.id === txCashboxId);
                      const avail = Number(sel?.current_balance || 0);
                      if (!sel || (avail > 0 && txAmount <= avail)) return null;
                      return (
                        <p role="alert" className="mt-1.5 rounded-lg border border-rose-300 bg-rose-50 px-2.5 py-1.5 text-[11px] font-bold text-rose-800">
                          رصيد «{sel.name_ar}» المتاح ({formatCurrency(avail)}) لا يكفي لصرف مبلغ {formatCurrency(txAmount)}.
                        </p>
                      );
                    })()}
                  </div>
                )}
                <div>
                  <label className="block font-bold mb-1">المبلغ (ج.م)</label>
                  <NumericInput step="0.01" required value={roundMoney(txAmount)} onChange={(e) => setTxAmount(roundMoney(e.target.value))} className="w-full h-9 px-2 bg-white border rounded-lg font-extrabold" />
                </div>
              </div>
            )}

            <div>
              <label className="block font-bold mb-1">البيان والملاحظات</label>
              <input type="text" value={txNotes} onChange={(e) => setTxNotes(e.target.value)} placeholder="مثال: رد شكائر مقطوعة أو بونص شهر 11" className="w-full h-9 px-3 border rounded-lg" />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="outline" onClick={() => setTxModalSupplier(null)}>إلغاء</Button>
              <Button
                type="submit"
                disabled={
                  busy ||
                  (txType === "ADVANCE_PAYMENT" &&
                    (() => {
                      const sel = cashboxes.find((c) => c.id === txCashboxId);
                      const avail = Number(sel?.current_balance || 0);
                      return !sel || avail <= 0 || txAmount > avail;
                    })())
                }
              >
                {busy ? "جاري التنفيذ..." : "تأكيد وترحيل الحركة"}
              </Button>
            </div>
          </form>
        </div>
      )}

      {cancelTransaction && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-md rounded-2xl border border-border bg-surface p-6 shadow-2xl">
            <h3 className="text-base font-extrabold">إلغاء حركة المورد {cancelTransaction.tx_number}</h3>
            <p className="mt-1 text-xs text-muted">سيتم عكس الرصيد والأسهم المخزنية وفق نوع الحركة.</p>
            <label className="mt-4 block text-xs font-bold">سبب الإلغاء *</label>
            <textarea value={cancelTransactionReason} onChange={(event) => setCancelTransactionReason(event.target.value)} rows={3} className="mt-1 w-full rounded-lg border border-border p-2.5 text-sm" />
            <div className="mt-4 flex justify-end gap-2"><Button variant="outline" onClick={() => setCancelTransaction(null)}>تراجع</Button><Button disabled={busy} onClick={() => void handleCancelTransaction()}>{busy ? "جارٍ الإلغاء..." : "تأكيد الإلغاء"}</Button></div>
          </div>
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
            <div className="grid grid-cols-3 gap-2 rounded-xl border bg-gray-50 p-3 text-xs">
              <div><span className="text-muted block">إجمالي التوريدات (دائن)</span><strong className="text-rose-700 font-mono">{formatCurrency(statementCreditTotal)}</strong></div>
              <div><span className="text-muted block">إجمالي المسدد والمرتجع (مدين)</span><strong className="text-emerald-700 font-mono">{formatCurrency(statementDebitTotal)}</strong></div>
              <div><span className="text-muted block">الرصيد الحالي للمورد</span><strong className="text-gray-900 font-mono">{formatCurrency(statementSupplier.current_balance)}</strong></div>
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
                {statementOpening !== 0 && (
                  <tr className="bg-amber-50/70">
                    <td className="p-2">-</td>
                    <td className="p-2 font-bold">رصيد افتتاحي سابق</td>
                    <td className="p-2 text-center">-</td>
                    <td className="p-2 text-center">-</td>
                    <td className="p-2 text-left font-black">{formatCurrency(statementOpening)}</td>
                  </tr>
                )}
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
