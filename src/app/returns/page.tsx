"use client";

import React, { useEffect, useState } from "react";
import {
  RotateCcw,
  PlusCircle,
  Search,
  Filter,
  AlertTriangle,
  CheckCircle2,
  Boxes,
  Wallet,
  FileText,
  X,
  ShieldAlert,
  ArrowDownLeft,
  Printer,
  Ban,
} from "lucide-react";
import { AppShell } from "@/components/layout/app-shell";
import { StatCard } from "@/components/ui/stat-card";
import { Button } from "@/components/ui/button";
import { NumericInput } from "@/components/ui/numeric-input";
import { PanelDialog } from "@/components/ui/panel-dialog";
import { formatCurrency, formatDate } from "@/lib/utils";
import { resolveCompanyIdentity, type ResolvedCompanyIdentity } from "@/lib/company-identity";
import { computeInvoiceReturnSummary } from "@/lib/invoice-status";
import { projectCreditSettlementBalance } from "@/lib/customer-statement";
import { getSalesReturnApproverNames, processSalesReturn, voidSalesReturn } from "@/server/actions/returns";
import { createClient } from "@/lib/supabase/client";
import { useShell } from "@/components/layout/shell-context";
import { hasPermission } from "@/lib/auth/permissions";
import { filterFullyReturnedInvoices, remainingReturnableQuantity } from "@/lib/sales-quantity";
import { calculateSalesReturnRefund } from "@/lib/sales-return-refund";
import { formatBaseUnitReturnQuantity } from "@/lib/sales-return-display";

interface SalesReturnRow {
  id: string;
  return_number: string;
  original_invoice_number: string;
  customer_name: string;
  return_date: string;
  total_refund_amount: number;
  net_refund_amount: number;
  vat_refund_amount: number;
  debt_reduction_amount: number;
  credit_added_amount: number;
  refund_method: "CASH" | "CREDIT";
  cashbox_name?: string;
  reason: string;
  items_summary: string;
  has_damaged_goods: boolean;
  target_warehouse_name: string;
  historical_cogs_reversed: number;
  approved_by_name: string;
  status: "APPROVED" | "VOIDED";
  void_reason?: string | null;
}

const initialReturns: SalesReturnRow[] = [];

interface InvoiceOption {
  id: string;
  invoice_number: string;
  invoice_date: string;
  total_amount: number;
  paid_amount: number;
  remaining_balance: number;
  payment_type: string;
  customer_name_snap: string;
  customer_phone: string;
  customer_balance: number;
  customer_credit_balance: number;
  lines: Array<{
    id: string;
    product_name_snap: string;
    entered_quantity: number;
    historical_cogs: number;
    unit_name: string;
    unit_price_snap: number;
    total_line_amount: number;
    vat_amount: number;
    vat_rate_snap: number;
    returned_quantity: number;
    remaining_quantity: number;
  }>;
}
interface CashboxOption { id: string; name_ar: string; current_balance: number }

interface ReturnLineDraft {
  original_line_id: string;
  returned_qty: string;
  is_damaged: boolean;
}

const createInitialReturnForm = () => ({
  invoice_id: "",
  invoice_number: "",
  customer_name: "",
  return_date: new Date().toISOString().split("T")[0],
  refund_method: "CREDIT" as "CASH" | "CREDIT",
  cashbox_id: "",
  reason: "",
});

const formatReturnQuantity = (quantity: number) =>
  new Intl.NumberFormat("ar-EG-u-nu-latn", { maximumFractionDigits: 3 }).format(quantity);

const getReturnItemDisplay = (productName: string, unitName: string) => {
  const packageMatch = productName.match(/\s*-\s*(شيكارة\s+\d+(?:\.\d+)?\s*كجم)\s*$/);
  if (!packageMatch || packageMatch.index === undefined) return { productName, unitName };
  return {
    productName: productName.slice(0, packageMatch.index).trim(),
    unitName: unitName === "شيكارة" ? packageMatch[1] : unitName,
  };
};

export default function ReturnsPage() {
  const [returnsList, setReturnsList] = useState<SalesReturnRow[]>(initialReturns);
  const [companyIdentity, setCompanyIdentity] = useState<ResolvedCompanyIdentity | null>(null);
  const [printTarget, setPrintTarget] = useState<SalesReturnRow | null>(null);
  const [searchTerm, setSearchTerm] = useState("");
  const [methodFilter, setMethodFilter] = useState("ALL");
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [actionLoading, setActionLoading] = useState(false);
  const [actionError, setActionError] = useState("");
  const [actionSuccess, setActionSuccess] = useState("");
  const [voidTarget, setVoidTarget] = useState<SalesReturnRow | null>(null);
  const [voidReason, setVoidReason] = useState("");
  const [voidError, setVoidError] = useState("");
  const [voidSuccess, setVoidSuccess] = useState("");
  const [voidLoading, setVoidLoading] = useState(false);
  const [loadingData, setLoadingData] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [requestedInvoiceNotice, setRequestedInvoiceNotice] = useState("");
  const [invoices, setInvoices] = useState<InvoiceOption[]>([]);
  const [invoiceSearch, setInvoiceSearch] = useState("");
  const [invoiceDateFrom, setInvoiceDateFrom] = useState("");
  const [invoiceDateTo, setInvoiceDateTo] = useState("");
  const [returnLineDrafts, setReturnLineDrafts] = useState<ReturnLineDraft[]>([]);
  const [lineErrors, setLineErrors] = useState<Record<string, string>>({});
  const [cashboxes, setCashboxes] = useState<CashboxOption[]>([]);
  const { userAccess } = useShell();
  const canProcessReturn = hasPermission(userAccess?.roleCode || "", userAccess?.permissions, "sales_return_approve");

  // Form State for new return
  const [formData, setFormData] = useState(createInitialReturnForm);
  const selectedInvoice = invoices.find((invoice) => invoice.id === formData.invoice_id);
  const selectedInvoiceDue = selectedInvoice ? Math.max(0, Number(selectedInvoice.remaining_balance || 0)) : 0;
  const isSelectedInvoiceFullyPaid = Boolean(selectedInvoice && selectedInvoiceDue <= 0);
  const selectedReturnLines = selectedInvoice?.lines.filter((line) =>
    returnLineDrafts.some((draft) => draft.original_line_id === line.id)
  ) || [];
  const refund = selectedReturnLines.reduce((total, line) => {
    const draft = returnLineDrafts.find((item) => item.original_line_id === line.id);
    const lineRefund = calculateSalesReturnRefund({
      enteredQuantity: line.entered_quantity,
      returnedQuantity: Number(draft?.returned_qty || 0),
      netAmount: line.total_line_amount,
      vatAmount: line.vat_amount,
    });
    return {
      netAmount: total.netAmount + lineRefund.netAmount,
      vatAmount: total.vatAmount + lineRefund.vatAmount,
      grossAmount: total.grossAmount + lineRefund.grossAmount,
    };
  }, { netAmount: 0, vatAmount: 0, grossAmount: 0 });
  const refundAmount = refund.grossAmount;
  const projectedDebtReduction = selectedInvoice ? Math.min(selectedInvoiceDue, refundAmount) : 0;
  const projectedCreditAddition = Math.max(0, Number((refundAmount - projectedDebtReduction).toFixed(2)));
  const projectedCustomerBalance = selectedInvoice
    ? Number((selectedInvoice.customer_balance - projectedDebtReduction).toFixed(2))
    : 0;
  const projectedCustomerCreditBalance = selectedInvoice
    ? Number((selectedInvoice.customer_credit_balance + projectedCreditAddition).toFixed(2))
    : 0;

  useEffect(() => {
    const supabase = createClient();
    void (async () => {
      setLoadingData(true);
      setLoadError("");
      try {
        const [returnResult, invoiceResult, cashboxResult, returnLineResult, unitResult, orgResult] = await Promise.all([
          supabase.from("sales_returns").select("id,original_invoice_id,return_number,return_date,total_refund_amount,net_refund_amount,vat_refund_amount,debt_reduction_amount,credit_added_amount,reason,approved_by,refund_method,cashbox_id,status,void_reason,voided_at,original_invoice:sales_invoices(invoice_number,customer_name_snap),lines:sales_return_lines(is_damaged,returned_quantity,historical_unit_cost,total_refund,unit:units!sales_return_lines_unit_id_fkey(name_ar),target_warehouse:warehouses(name_ar),product:products(name_ar,base_unit_id),original_line:sales_invoice_lines!sales_return_lines_original_line_id_fkey(product_name_snap,conversion_factor))").order("created_at", { ascending: false }),
          supabase.from("sales_invoices").select("id,invoice_number,invoice_date,total_amount,paid_amount,remaining_balance,payment_type,customer_name_snap,status,warehouse:warehouses(name_ar),customer:customers!sales_invoices_customer_id_fkey(name_ar,phone,current_balance,credit_balance),lines:sales_invoice_lines(id,product_name_snap,entered_quantity,entered_unit_id,historical_cogs,unit_price_snap,total_line_amount,vat_amount,vat_rate_snap,unit:units!sales_invoice_lines_entered_unit_id_fkey(name_ar))").eq("status", "APPROVED").order("invoice_date", { ascending: false }),
          supabase.from("cashboxes").select("id,name_ar,type,is_active,current_balance").order("current_balance", { ascending: false }),
          supabase.from("sales_return_lines").select("sales_return_id,original_line_id,returned_quantity"),
          supabase.from("units").select("id,name_ar"),
          supabase.from("organizations").select("name_ar, tax_number, commercial_reg, settings").limit(1).maybeSingle(),
        ]);
        if (orgResult.data) {
          setCompanyIdentity(resolveCompanyIdentity(orgResult.data));
        }
        if (returnResult.error || invoiceResult.error || cashboxResult.error || returnLineResult.error || unitResult.error) {
          throw new Error("تعذر تحميل بيانات المرتجعات أو الفواتير أو الخزائن.");
        }

        const returns = returnResult.data || [];
        const approverIds = [...new Set(returns.map((item: any) => item.approved_by).filter(Boolean))];
        let approverNames = new Map<string, string>();
        if (approverIds.length > 0) {
          const approverResult = await getSalesReturnApproverNames(approverIds);
          if (approverResult.success) {
            approverNames = new Map<string, string>(Object.entries(approverResult.names));
          } else {
            setLoadError(approverResult.error || "تعذر تحميل أسماء بعض معتمدي المرتجعات؛ تم عرض السجلات بدونها.");
          }
        }
        const unitNames = new Map((unitResult.data || []).map((unit: any) => [unit.id, unit.name_ar]));
        const cashboxNames = new Map((cashboxResult.data || []).map((item: any) => [item.id, item.name_ar]));
        setReturnsList(returns.map((item: any) => ({
          id: item.id,
          return_number: item.return_number,
          original_invoice_number: item.original_invoice?.invoice_number || "-",
          customer_name: item.original_invoice?.customer_name_snap || "عميل",
          return_date: item.return_date,
          total_refund_amount: Number(item.total_refund_amount || 0),
          net_refund_amount: Number(item.net_refund_amount || 0),
          vat_refund_amount: Number(item.vat_refund_amount || 0),
          debt_reduction_amount: Number(item.debt_reduction_amount || 0),
          credit_added_amount: Number(item.credit_added_amount || 0),
          refund_method: item.refund_method === "CASH" ? "CASH" : "CREDIT",
          cashbox_name: item.cashbox_id ? cashboxNames.get(item.cashbox_id) || "خزينة غير متاحة" : undefined,
          reason: item.reason,
          items_summary: (item.lines || []).filter((line: any) => Number(line.returned_quantity) > 0).map((line: any) => {
            const productName = line.original_line?.product_name_snap || line.product?.name_ar || "صنف";
            const unitName = line.unit?.name_ar || "وحدة";
            const display = getReturnItemDisplay(productName, unitName);
            const conversionFactor = Number(line.original_line?.conversion_factor || 1);
            const baseUnitName = line.product?.base_unit_id ? unitNames.get(line.product.base_unit_id) || "وحدة أساس" : "وحدة أساس";
            return `${display.productName} - ${formatBaseUnitReturnQuantity(Number(line.returned_quantity), conversionFactor, display.unitName, baseUnitName)}`;
          }).join("، ") || "-",
          has_damaged_goods: (item.lines || []).some((line: any) => Number(line.returned_quantity) > 0 && line.is_damaged),
          target_warehouse_name: item.lines?.find((line: any) => Number(line.returned_quantity) > 0 && line.target_warehouse)?.target_warehouse?.name_ar || "-",
          historical_cogs_reversed: (item.lines || []).filter((line: any) => Number(line.returned_quantity) > 0).reduce((sum: number, line: any) => sum + Number(line.historical_unit_cost || 0) * Number(line.returned_quantity || 0), 0),
          approved_by_name: approverNames.get(item.approved_by) || "موظف غير معروف",
          status: item.status === "VOIDED" ? "VOIDED" : "APPROVED",
          void_reason: item.void_reason || null,
        })));

        const activeReturnIds = new Set(returns.filter((item: any) => item.status !== "VOIDED").map((item: any) => item.id));
        const returnedByLine = new Map<string, number>();
        (returnLineResult.data || []).filter((line: any) => activeReturnIds.has(line.sales_return_id)).forEach((line: any) => {
          returnedByLine.set(line.original_line_id, (returnedByLine.get(line.original_line_id) || 0) + Number(line.returned_quantity || 0));
        });

        const returnsByInvoice = new Map<string, any[]>();
        returns.forEach((ret: any) => {
          const invId = ret.original_invoice_id;
          if (!invId) return;
          const list = returnsByInvoice.get(invId) || [];
          list.push(ret);
          returnsByInvoice.set(invId, list);
        });

        const invoiceOptions = filterFullyReturnedInvoices((invoiceResult.data || []).map((invoice: any) => {
          const summary = computeInvoiceReturnSummary({
            status: invoice.status,
            total_amount: invoice.total_amount,
            paid_amount: invoice.paid_amount,
            salesReturns: returnsByInvoice.get(invoice.id) || [],
          });
          return {
          id: invoice.id,
          invoice_number: invoice.invoice_number,
          invoice_date: invoice.invoice_date,
          total_amount: Number(invoice.total_amount || 0),
          paid_amount: Number(invoice.paid_amount || 0),
          remaining_balance: summary.netRemainingDue,
          payment_type: invoice.payment_type || "CASH",
          customer_name_snap: invoice.customer_name_snap || "عميل",
          warehouse_name: Array.isArray(invoice.warehouse) ? invoice.warehouse[0]?.name_ar || "مخزن الفاتورة" : invoice.warehouse?.name_ar || "مخزن الفاتورة",
          customer_phone: invoice.customer?.phone || "",
          customer_balance: Number(invoice.customer?.current_balance || 0),
          customer_credit_balance: Number(invoice.customer?.credit_balance || 0),
          lines: (invoice.lines || []).map((line: any) => {
            const enteredQuantity = Number(line.entered_quantity || 0);
            const returnedQuantity = returnedByLine.get(line.id) || 0;
            const display = getReturnItemDisplay(line.product_name_snap || "صنف", line.unit?.name_ar || "وحدة");
            return {
              ...line,
              product_name_snap: display.productName,
              entered_quantity: enteredQuantity,
              historical_cogs: Number(line.historical_cogs || 0),
              unit_name: display.unitName,
              unit_price_snap: Number(line.unit_price_snap || 0),
              total_line_amount: Number(line.total_line_amount || 0),
              vat_amount: Number(line.vat_amount || 0),
              vat_rate_snap: Number(line.vat_rate_snap || 0),
              returned_quantity: returnedQuantity,
              remaining_quantity: remainingReturnableQuantity(enteredQuantity, returnedQuantity),
            };
          }).filter((line: any) => line.remaining_quantity > 0),
          };
        }));
        setInvoices(invoiceOptions);
        setCashboxes((cashboxResult.data || []).filter((box: any) => box.is_active && box.type === "CASH"));

        const requestedInvoiceId = new URLSearchParams(window.location.search).get("invoiceId");
        const requestedInvoice = invoiceOptions.find((invoice: InvoiceOption) => invoice.id === requestedInvoiceId);
        if (requestedInvoice) {
          setRequestedInvoiceNotice("");
          setActionError("");
          setActionSuccess("");
          setFormData((current) => ({
            ...current,
            invoice_id: requestedInvoice.id,
            invoice_number: requestedInvoice.invoice_number,
            customer_name: requestedInvoice.customer_name_snap,
          }));
          setInvoiceSearch(requestedInvoice.invoice_number);
          setReturnLineDrafts([]);
          setLineErrors({});
          setIsModalOpen(true);
        } else if (requestedInvoiceId) {
          const requestedInvoiceRecord = (invoiceResult.data || []).find((invoice: any) => invoice.id === requestedInvoiceId);
          const requestedLines = requestedInvoiceRecord?.lines || [];
          const fullyReturned = requestedLines.length > 0 && requestedLines.every((line: any) =>
            remainingReturnableQuantity(
              Number(line.entered_quantity || 0),
              returnedByLine.get(line.id) || 0
            ) === 0
          );
          if (fullyReturned) {
            setRequestedInvoiceNotice("لا يمكن تسجيل مرتجع لهذه الفاتورة؛ تم إرجاع جميع الكميات منها بالفعل.");
          }
        }
      } catch (error) {
        setLoadError(error instanceof Error ? error.message : "تعذر تحميل بيانات المرتجعات. أعد المحاولة.");
      } finally {
        setLoadingData(false);
      }
    })();
  }, []);

  const filteredReturns = returnsList.filter((item) => {
    const matchesSearch =
      item.return_number.toLowerCase().includes(searchTerm.toLowerCase()) ||
      item.original_invoice_number.toLowerCase().includes(searchTerm.toLowerCase()) ||
      item.customer_name.includes(searchTerm) ||
      item.reason.includes(searchTerm) ||
      (item.void_reason || "").includes(searchTerm);

    const matchesMethod = methodFilter === "ALL" || item.refund_method === methodFilter;
    return matchesSearch && matchesMethod;
  });

  const filteredInvoices = invoices.filter((invoice) => {
    const query = invoiceSearch.trim().toLocaleLowerCase();
    const matchesSearch = !query || [invoice.invoice_number, invoice.customer_name_snap, invoice.customer_phone]
      .some((value) => value.toLocaleLowerCase().includes(query));
    const invoiceDate = String(invoice.invoice_date).slice(0, 10);
    const matchesFrom = !invoiceDateFrom || invoiceDate >= invoiceDateFrom;
    const matchesTo = !invoiceDateTo || invoiceDate <= invoiceDateTo;
    return matchesSearch && matchesFrom && matchesTo;
  });

  const getInvoiceReturnableAmount = (invoice: InvoiceOption) => invoice.lines.reduce((total, line) => {
    const lineRefund = calculateSalesReturnRefund({
      enteredQuantity: line.entered_quantity,
      returnedQuantity: line.remaining_quantity,
      netAmount: line.total_line_amount,
      vatAmount: line.vat_amount,
    });
    return total + lineRefund.grossAmount;
  }, 0);

  const activeReturns = returnsList.filter((item) => item.status === "APPROVED");
  const totalRefundAmount = activeReturns.reduce((sum, r) => sum + r.total_refund_amount, 0);
  const totalDamagedCount = activeReturns.filter((r) => r.has_damaged_goods).length;
  const totalCogsReversed = activeReturns.reduce((sum, r) => sum + r.historical_cogs_reversed, 0);

  const handlePrintReturn = (item: SalesReturnRow) => {
    setPrintTarget(item);
    requestAnimationFrame(() => {
      document.body.classList.add("erp-return-printing");
      window.addEventListener("afterprint", () => document.body.classList.remove("erp-return-printing"), { once: true });
      window.print();
    });
  };

  const handleCreateReturn = async (e: React.FormEvent) => {
    e.preventDefault();
    setActionError("");
    setActionSuccess("");
    if (!formData.invoice_id || returnLineDrafts.length === 0 || !formData.reason.trim()) {
      setActionError("يرجى اختيار الفاتورة وبند واحد على الأقل وكتابة سبب الإرجاع.");
      return;
    }
    const quantityErrors: Record<string, string> = {};
    returnLineDrafts.forEach((draft) => {
      const line = selectedInvoice?.lines.find((item) => item.id === draft.original_line_id);
      const quantity = Number(draft.returned_qty);
      if (!draft.returned_qty || !Number.isFinite(quantity) || quantity <= 0) {
        quantityErrors[draft.original_line_id] = "أدخل كمية أكبر من صفر.";
      } else if (line && quantity > line.remaining_quantity) {
        const display = getReturnItemDisplay(line.product_name_snap, line.unit_name);
        quantityErrors[draft.original_line_id] = `لا يمكن إرجاع أكثر من ${formatReturnQuantity(line.remaining_quantity)} ${display.unitName}.`;
      }
    });
    if (Object.keys(quantityErrors).length > 0) {
      setLineErrors(quantityErrors);
      setActionError("يرجى تصحيح كميات البنود المحددة قبل اعتماد المرتجع.");
      document.getElementById(`return-quantity-${Object.keys(quantityErrors)[0]}`)?.focus();
      return;
    }
    if (formData.refund_method === "CASH" && !formData.cashbox_id) {
      setActionError("يلزم اختيار الخزينة للرد النقدي.");
      return;
    }

    setActionLoading(true);
    try {
      const result = await processSalesReturn({
        original_invoice_id: formData.invoice_id,
        return_date: formData.return_date,
        reason: formData.reason,
        refund_method: formData.refund_method,
        cashbox_id: formData.cashbox_id || null,
        lines: returnLineDrafts.map((draft) => ({
          original_line_id: draft.original_line_id,
          returned_qty: Number(draft.returned_qty),
          is_damaged: draft.is_damaged,
          custom_notes: formData.reason,
        })),
      });
      if (!result.success) {
        setActionError(result.error);
        return;
      }

      const returnNumber = result.data.return_number;
      const cashboxName = cashboxes.find((cashbox) => cashbox.id === formData.cashbox_id)?.name_ar;
      const summaryLines = returnLineDrafts.map((draft) => {
        const line = selectedInvoice?.lines.find((item) => item.id === draft.original_line_id);
        if (!line) return "";
        const display = getReturnItemDisplay(line.product_name_snap, line.unit_name);
        return `${display.productName} - ${formatReturnQuantity(Number(draft.returned_qty))} ${display.unitName}`;
      }).filter(Boolean);
      const hasDamagedGoods = returnLineDrafts.some((draft) => draft.is_damaged);
      const hasUndamagedGoods = returnLineDrafts.some((draft) => !draft.is_damaged);
      setReturnsList((current) => [{
        id: result.data.return_id,
        return_number: returnNumber,
        original_invoice_number: formData.invoice_number,
        customer_name: formData.customer_name,
        return_date: formData.return_date,
        total_refund_amount: Number(result.data.total_refund_amount || 0),
        net_refund_amount: Number(result.data.net_refund_amount || 0),
        vat_refund_amount: Number(result.data.vat_refund_amount || 0),
        debt_reduction_amount: Number(result.data.debt_reduction_amount ?? projectedDebtReduction),
        credit_added_amount: Number(result.data.credit_added_amount ?? projectedCreditAddition),
        refund_method: formData.refund_method,
        cashbox_name: cashboxName,
        reason: formData.reason,
        items_summary: summaryLines.join("، "),
        has_damaged_goods: hasDamagedGoods,
        target_warehouse_name: hasDamagedGoods && hasUndamagedGoods ? "مخازن متعددة" : hasDamagedGoods ? "مخزن التوالف" : ((selectedInvoice as any)?.warehouse_name || "مخزن الفاتورة"),
        historical_cogs_reversed: returnLineDrafts.reduce((total, draft) => {
          const line = selectedInvoice?.lines.find((item) => item.id === draft.original_line_id);
          return total + (line?.entered_quantity ? line.historical_cogs / line.entered_quantity * Number(draft.returned_qty) : 0);
        }, 0),
        approved_by_name: result.data.approved_by_name,
        status: "APPROVED",
        void_reason: null,
      }, ...current]);
      const successMessage = formData.refund_method === "CASH"
        ? `تم اعتماد المرتجع ${returnNumber} ورد مبلغ ${formatCurrency(Number(result.data.total_refund_amount || refundAmount))} نقداً من «${cashboxName || "الخزينة"}».`
        : (() => {
            const debtRed = Number(result.data.debt_reduction_amount ?? projectedDebtReduction);
            const credAdd = Number(result.data.credit_added_amount ?? projectedCreditAddition);
            if (credAdd > 0 && debtRed === 0) {
              return `تم اعتماد المرتجع ${returnNumber} وإضافة ${formatCurrency(credAdd)} كرصيد دائن للعميل (الفاتورة مدفوعة بالكامل).`;
            }
            if (credAdd > 0 && debtRed > 0) {
              return `تم اعتماد المرتجع ${returnNumber}: خُصم ${formatCurrency(debtRed)} من المديونية وأُضيف ${formatCurrency(credAdd)} كرصيد دائن للعميل.`;
            }
            return `تم اعتماد المرتجع ${returnNumber} وخصم ${formatCurrency(debtRed)} من مديونية العميل.`;
          })();
      setActionSuccess(successMessage);
      alert(successMessage);
      setFormData(createInitialReturnForm());
      setReturnLineDrafts([]);
      setLineErrors({});
      setIsModalOpen(false);
    } catch (error) {
      setActionError(error instanceof Error ? error.message : "فشل تسجيل المرتجع.");
    } finally {
      setActionLoading(false);
    }
  };

  const handleVoidReturn = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!voidTarget || voidReason.trim().length < 3) {
      setVoidError("سبب إلغاء المرتجع مطلوب بالتفصيل للتدقيق.");
      return;
    }

    setVoidLoading(true);
    setVoidError("");
    try {
      const result = await voidSalesReturn(voidTarget.id, voidReason.trim());
      if (!result.success) {
        setVoidError(result.error);
        return;
      }

      setReturnsList((current) => current.map((item) => item.id === voidTarget.id
        ? { ...item, status: "VOIDED", void_reason: voidReason.trim() }
        : item));
      setVoidSuccess(`تم إلغاء المرتجع ${voidTarget.return_number} وعكس قيوده.`);
      setVoidTarget(null);
      setVoidReason("");
    } catch (error) {
      setVoidError(error instanceof Error ? error.message : "تعذر إلغاء المرتجع.");
    } finally {
      setVoidLoading(false);
    }
  };

  return (
    <AppShell
      breadcrumbs={[
        { label: "الرئيسية", href: "/" },
        { label: "المرتجعات والإلغاءات" },
      ]}
    >
      <div className="space-y-6">
        {/* Header */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold text-gray-900 flex items-center gap-2">
              <RotateCcw className="w-7 h-7 text-primary" />
              إدارة المرتجعات والتسويات المخزنية والمالية
            </h1>
            <p className="text-sm text-gray-500 mt-1">
              إرجاع بضاعة بربط ذري بالفاتورة الأصلية، عزل الهالك إلى مخزن التوالف، والحفاظ على ثبات التكلفة التاريخية
            </p>
          </div>

          {canProcessReturn && <Button
            onClick={() => {
              setRequestedInvoiceNotice("");
              setActionError("");
              setActionSuccess("");
              setFormData(createInitialReturnForm());
              setInvoiceSearch("");
              setInvoiceDateFrom("");
              setInvoiceDateTo("");
              setReturnLineDrafts([]);
              setLineErrors({});
              setIsModalOpen(true);
            }}
            className="flex items-center gap-2 bg-primary hover:bg-primary-hover text-white shadow-sm"
          >
            <PlusCircle className="w-5 h-5" />
            <span>تسجيل إذن مرتجع مبيعات</span>
          </Button>}
        </div>

        {requestedInvoiceNotice && <p role="status" className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-xs font-bold text-amber-800">{requestedInvoiceNotice}</p>}
        {voidSuccess && <p role="status" aria-live="polite" className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-bold text-emerald-800">{voidSuccess}</p>}
        {loadError && <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-bold text-rose-800">{loadError} <button type="button" className="mr-2 underline" onClick={() => window.location.reload()}>إعادة المحاولة</button></p>}

        {/* KPIs */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <StatCard
            title="إجمالي مبالغ المرتجعات"
            value={loadingData ? "—" : formatCurrency(totalRefundAmount)}
            subtitle="مردودات مبيعات محصلة"
            icon={ArrowDownLeft}
            color="primary"
          />
          <StatCard
            title="تكلفة البضاعة المستردة"
            value={loadingData ? "—" : formatCurrency(totalCogsReversed)}
            subtitle="معادة لطبقات المخزون"
            icon={Boxes}
            color="neutral"
          />
          <StatCard
            title="مرتجعات معيبة / تالفة"
            value={loadingData ? "—" : totalDamagedCount}
            subtitle="معزولة في مخزن التوالف"
            icon={AlertTriangle}
            color="warning"
          />
          <StatCard
            title="المرتجعات السليمة"
            value={loadingData ? "—" : returnsList.length - totalDamagedCount}
            subtitle="أعيدت للرصيد المتاح للبيع"
            icon={CheckCircle2}
            color="success"
          />
        </div>

        {/* Search & Filter */}
        <div className="bg-white p-4 rounded-xl border border-gray-200 shadow-xs flex flex-col md:flex-row items-center justify-between gap-4">
          <div className="relative flex-1 w-full">
            <Search className="w-4 h-4 text-gray-400 absolute right-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              placeholder="بحث برقم المرتجع، الفاتورة الأصلية، العميل، أو سبب الإرجاع..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="w-full pr-9 pl-4 py-2 border border-gray-300 rounded-lg text-sm focus:outline-hidden focus:border-primary focus:ring-1 focus:ring-primary"
            />
          </div>

          <div className="flex items-center gap-2 w-full md:w-auto">
            <Filter className="w-4 h-4 text-gray-400" />
            <select
              value={methodFilter}
              onChange={(e) => setMethodFilter(e.target.value)}
              className="border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-hidden focus:border-primary bg-white min-w-[160px]"
            >
              <option value="ALL">جميع طرق التسوية</option>
              <option value="CREDIT">خصم من مديونية العميل</option>
              <option value="CASH">رد نقدي فوري من الخزينة</option>
            </select>
          </div>
        </div>

        {/* Returns Table */}
        <div className="bg-white rounded-xl border border-gray-200 shadow-xs overflow-hidden">
          <div className="space-y-3 p-3 md:hidden" aria-label="قائمة المرتجعات على الهاتف">
            {loadingData ? <div className="py-10 text-center text-xs text-gray-500">جارٍ تحميل المرتجعات...</div> : !loadError && filteredReturns.length === 0 ? <div className="py-10 text-center text-xs text-gray-500">لا توجد أذونات مرتجعات مطابقة لمعايير البحث</div> : filteredReturns.map((item) => (
              <article key={item.id} className="rounded-lg border border-gray-200 p-4">
                <div className="flex items-start justify-between gap-3"><div><h2 className="font-mono text-sm font-bold text-gray-900">{item.return_number}</h2><p className="text-[11px] text-gray-400">{item.return_date}</p>{item.status === "VOIDED" && <span className="mt-1 inline-block rounded border border-rose-200 bg-rose-50 px-2 py-0.5 text-[11px] font-bold text-rose-800">ملغي</span>}</div><button type="button" onClick={() => handlePrintReturn(item)} className="print:hidden rounded-md border border-gray-200 p-2 text-gray-600" aria-label={`طباعة ${item.return_number}`}><Printer className="h-4 w-4" /></button></div>
                <dl className="mt-3 grid grid-cols-2 gap-2 text-xs"><div className="col-span-2"><dt className="text-[10px] text-gray-500">العميل / الفاتورة</dt><dd className="font-bold">{item.customer_name} · {item.original_invoice_number}</dd></div><div className="col-span-2"><dt className="text-[10px] text-gray-500">الأصناف</dt><dd className="font-medium">{item.items_summary}</dd></div><div><dt className="text-[10px] text-gray-500">قيمة الرد</dt><dd className="font-bold">{formatCurrency(item.total_refund_amount)}</dd></div><div><dt className="text-[10px] text-gray-500">طريقة التسوية</dt><dd>{item.refund_method === "CREDIT" ? "رصيد دائن" : "نقدي"}</dd></div><div className="col-span-2"><dt className="text-[10px] text-gray-500">المخزن الوجهة</dt><dd>{item.has_damaged_goods ? `عزل بهالك: ${item.target_warehouse_name}` : `سليم: ${item.target_warehouse_name}`}</dd></div></dl>
                {item.status === "APPROVED" && canProcessReturn && <button type="button" onClick={() => { setVoidTarget(item); setVoidReason(""); setVoidError(""); }} className="mt-3 inline-flex h-9 items-center gap-1 rounded-lg border border-gray-200 px-3 text-xs"><Ban className="h-3.5 w-3.5" />إلغاء المرتجع</button>}
              </article>
            ))}
          </div>
          <div role="region" aria-label="قائمة المرتجعات" tabIndex={0} className="hidden overflow-x-auto focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand md:block">
            <table className="w-full min-w-[980px] text-right text-xs">
              <thead className="bg-gray-50 border-b border-gray-200 text-gray-600 font-semibold">
                <tr>
                  <th className="py-3 px-4">رقم المرتجع والتاريخ</th>
                  <th className="py-3 px-4">الفاتورة الأصلية والعميل</th>
                  <th className="py-3 px-4">الأصناف المرتجعة</th>
                  <th className="py-3 px-4">المخزن الوجهة والتصنيف</th>
                  <th className="py-3 px-4">قيمة الرد المالي</th>
                  <th className="py-3 px-4">طريقة التسوية</th>
                  <th className="py-3 px-4">التكلفة التاريخية المستردة</th>
                  <th className="py-3 px-4">المعتمد</th>
                  <th className="w-24 px-2 py-3">الإجراء</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {loadingData && <tr><td colSpan={9} className="py-10 text-center text-gray-500">جارٍ تحميل المرتجعات...</td></tr>}
                {!loadingData && !loadError && filteredReturns.length === 0 && <tr><td colSpan={9} className="py-10 text-center text-gray-500">لا توجد أذونات مرتجعات مطابقة لمعايير البحث</td></tr>}
                {filteredReturns.map((item) => (
                  <tr key={item.id} className="hover:bg-gray-50/70 transition-colors">
                    <td className="py-3.5 px-4 font-mono">
                      <div className="flex items-center gap-2"><div className="font-bold text-gray-900">{item.return_number}</div><button type="button" onClick={() => handlePrintReturn(item)} className="print:hidden rounded-md border border-gray-200 p-1.5 text-gray-600 hover:bg-gray-100" title="طباعة إيصال المرتجع"><Printer className="h-3.5 w-3.5" /><span className="sr-only">طباعة إيصال المرتجع {item.return_number}</span></button></div>
                      <div className="text-gray-400 text-[11px]">{item.return_date}</div>
                      {item.status === "VOIDED" && <span className="mt-1 inline-block rounded border border-rose-200 bg-rose-50 px-2 py-0.5 text-[11px] font-bold text-rose-800">ملغي</span>}
                    </td>
                    <td className="py-3.5 px-4">
                      <div className="font-bold text-gray-800">{item.customer_name}</div>
                      <div className="text-primary font-mono text-[11px]">
                        فاتورة: {item.original_invoice_number}
                      </div>
                    </td>
                    <td className="py-3.5 px-4">
                      <div className="font-medium text-gray-900">{item.items_summary}</div>
                      <div className="text-gray-500 text-[11px] mt-0.5 line-clamp-1 italic">
                        &quot;{item.reason}&quot;
                      </div>
                      {item.void_reason && <div className="mt-1 text-[11px] font-bold text-rose-700">سبب الإلغاء: {item.void_reason}</div>}
                    </td>
                    <td className="py-3.5 px-4">
                      {item.has_damaged_goods ? (
                        <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-rose-700 bg-rose-50 px-2 py-0.5 rounded-full border border-rose-200">
                          <AlertTriangle className="w-3 h-3" />
                          عزل بهالك: {item.target_warehouse_name}
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-full border border-emerald-200">
                          <CheckCircle2 className="w-3 h-3" />
                          سليم: {item.target_warehouse_name}
                        </span>
                      )}
                    </td>
                    <td className="py-3.5 px-4 font-bold text-gray-900 font-mono text-sm">
                      {formatCurrency(item.total_refund_amount)}
                    </td>
                    <td className="py-3.5 px-4">
                      {item.refund_method === "CREDIT" ? (
                        <span className="inline-block text-[11px] bg-blue-50 text-blue-700 border border-blue-200 px-2 py-0.5 rounded-md font-medium">
                          {item.credit_added_amount > 0 && item.debt_reduction_amount === 0
                            ? "إضافة رصيد دائن"
                            : item.credit_added_amount > 0 && item.debt_reduction_amount > 0
                              ? "خصم مديونية + رصيد دائن"
                              : "خصم من مديونية العميل"}
                        </span>
                      ) : (
                        <span className="inline-block text-[11px] bg-amber-50 text-amber-700 border border-amber-200 px-2 py-0.5 rounded-md font-medium">
                          صرف نقدي من الخزينة{item.cashbox_name ? `: ${item.cashbox_name}` : ""}
                        </span>
                      )}
                    </td>
                    <td className="py-3.5 px-4 font-mono text-gray-700 font-semibold">
                      {formatCurrency(item.historical_cogs_reversed)}
                    </td>
                    <td className="py-3.5 px-4 text-gray-500 text-[11px]">
                      {item.approved_by_name}
                    </td>
                    <td className="w-24 px-2 py-3.5">
                      {item.status === "APPROVED" && canProcessReturn ? (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          className="h-7 w-7 min-w-7 px-0 py-0"
                          aria-label={`إلغاء المرتجع ${item.return_number}`}
                          title={`إلغاء المرتجع ${item.return_number}`}
                          onClick={() => {
                            setVoidTarget(item);
                            setVoidReason("");
                            setVoidError("");
                          }}
                        >
                          <Ban className="h-3.5 w-3.5" aria-hidden="true" />
                        </Button>
                      ) : "-"}
                    </td>
                  </tr>
                ))}

              </tbody>
            </table>
          </div>
        </div>
      </div>

      {printTarget && (
        <div id="erp-return-receipt" className="erp-return-receipt hidden print:block">
          <div className="text-center border-b-2 border-gray-900 pb-3">
            <h1 className="text-xl font-black">إيصال مرتجع مبيعات</h1>
            {companyIdentity?.name && <p className="mt-1 text-sm font-bold">{companyIdentity.name}</p>}
            {companyIdentity?.metaLine && <p className="mt-0.5 text-[11px] text-gray-600">{companyIdentity.metaLine}</p>}
            <p className="text-xs">رقم المرتجع: {printTarget.return_number} | تاريخ التسجيل: <span className="whitespace-nowrap">{printTarget.return_date}</span></p>
          </div>
          <div className="mt-4 space-y-2 text-sm">
            <p><strong>الفاتورة الأصلية:</strong> {printTarget.original_invoice_number}</p>
            <p><strong>العميل:</strong> {printTarget.customer_name}</p>
            <p><strong>الأصناف:</strong> {printTarget.items_summary}</p>
            <p><strong>المخزن الوجهة:</strong> {printTarget.target_warehouse_name}</p>
            <p><strong>الحالة:</strong> {printTarget.has_damaged_goods ? "مرتجع تالف" : "مرتجع سليم"}</p>
            {printTarget.status === "VOIDED" && <p><strong>حالة الإذن:</strong> ملغي · سبب الإلغاء: {printTarget.void_reason}</p>}
            <p><strong>طريقة التسوية:</strong> {printTarget.refund_method === "CASH" ? `رد نقدي${printTarget.cashbox_name ? ` من ${printTarget.cashbox_name}` : ""}` : "خصم من مديونية العميل وإضافة الفائض دائناً"}</p>
            <p><strong>سبب المرتجع:</strong> {printTarget.reason}</p>
            <p className="border-t border-gray-300 pt-3 text-base"><strong>قيمة المرتجع:</strong> {formatCurrency(printTarget.total_refund_amount)}</p>
            <p><strong>ضريبة القيمة المضافة المستردة:</strong> {formatCurrency(printTarget.vat_refund_amount)}</p>
            <p><strong>التكلفة التاريخية المستردة:</strong> {formatCurrency(printTarget.historical_cogs_reversed)}</p>
            <p><strong>اعتماد بواسطة:</strong> {printTarget.approved_by_name}</p>
          </div>
        </div>
      )}

      {/* New Return Modal */}
      {isModalOpen && canProcessReturn && (
        <PanelDialog
          ariaLabel="تحرير إذن مرتجع مبيعات جديد"
          onClose={() => {
            setIsModalOpen(false);
            setActionError("");
            setActionSuccess("");
          }}
          panelClassName="contents"
        >
          <div className="bg-white rounded-2xl border border-gray-200 shadow-2xl w-full max-w-xl max-h-[calc(100dvh-2rem)] overflow-y-auto animate-in fade-in zoom-in-95">
            <div className="flex items-center justify-between p-5 border-b border-gray-100 bg-gray-50/50">
              <div className="flex items-center gap-2">
                <RotateCcw className="w-5 h-5 text-primary" />
                <h3 className="font-bold text-gray-900 text-lg">تحرير إذن مرتجع مبيعات جديد</h3>
              </div>
              <button
                type="button"
                aria-label="إغلاق"
                onClick={() => {
                  setIsModalOpen(false);
                  setActionError("");
                  setActionSuccess("");
                }}
                className="text-gray-400 hover:text-gray-600 p-1 rounded-lg"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleCreateReturn} className="p-6 space-y-4">
              {actionError && <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-bold text-rose-800">{actionError}</p>}
              {actionSuccess && <p role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-bold text-emerald-800">{actionSuccess}</p>}
              <section aria-labelledby="return-invoice-picker-heading" className="space-y-3">
                <h4 id="return-invoice-picker-heading" className="text-xs font-bold text-gray-800">فاتورة المبيعات الأصلية المعتمدة *</h4>
                <label htmlFor="return-invoice-search" className="sr-only">ابحث برقم الفاتورة أو اسم العميل أو هاتفه</label>
                <input
                  id="return-invoice-search"
                  type="search"
                  value={invoiceSearch}
                  onChange={(event) => setInvoiceSearch(event.target.value)}
                  placeholder="رقم الفاتورة، اسم العميل، أو رقم الهاتف..."
                  className="w-full border border-gray-300 rounded-lg p-2.5 text-sm focus:outline-hidden focus:border-primary"
                />
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="return-invoice-date-from" className="mb-1 block text-xs font-semibold text-gray-700">التاريخ من</label>
                    <input id="return-invoice-date-from" type="date" value={invoiceDateFrom} onChange={(event) => setInvoiceDateFrom(event.target.value)} className="w-full rounded-lg border border-gray-300 bg-white p-2 text-sm" />
                  </div>
                  <div>
                    <label htmlFor="return-invoice-date-to" className="mb-1 block text-xs font-semibold text-gray-700">التاريخ إلى</label>
                    <input id="return-invoice-date-to" type="date" value={invoiceDateTo} onChange={(event) => setInvoiceDateTo(event.target.value)} className="w-full rounded-lg border border-gray-300 bg-white p-2 text-sm" />
                  </div>
                </div>
                <p role="status" aria-live="polite" className="text-[11px] text-gray-600">{filteredInvoices.length} فاتورة متاحة</p>
                <div role="region" aria-label="نتائج الفواتير القابلة للإرجاع" className="max-h-56 space-y-2 overflow-y-auto rounded-lg border border-gray-200 p-2">
                  {filteredInvoices.map((invoice) => (
                    <button
                      key={invoice.id}
                      type="button"
                      aria-pressed={formData.invoice_id === invoice.id}
                      onClick={() => {
                        setFormData({
                          ...formData,
                          invoice_id: invoice.id,
                          invoice_number: invoice.invoice_number,
                          customer_name: invoice.customer_name_snap,
                        });
                        setReturnLineDrafts([]);
                        setLineErrors({});
                        setActionError("");
                      }}
                      className={`w-full rounded-lg border p-3 text-right text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${formData.invoice_id === invoice.id ? "border-primary bg-primary/5" : "border-gray-200 bg-white hover:bg-gray-50"}`}
                    >
                      <span className="flex flex-wrap items-center justify-between gap-1 font-bold text-gray-900">
                        <span className="font-mono">{invoice.invoice_number}</span>
                        <span>{formatDate(invoice.invoice_date)}</span>
                      </span>
                      <span className="mt-1 block break-words text-gray-700">{invoice.customer_name_snap}{invoice.customer_phone ? ` · ${invoice.customer_phone}` : ""}</span>
                      <span className="mt-1 flex flex-wrap gap-x-3 text-gray-600">
                        <span>الإجمالي: {formatCurrency(invoice.total_amount)}</span>
                        <span>المتاح للإرجاع: {formatCurrency(getInvoiceReturnableAmount(invoice))}</span>
                      </span>
                    </button>
                  ))}
                  {invoices.length === 0 && <p className="p-3 text-center text-xs text-gray-600">لا توجد فواتير معتمدة بكميات متبقية للإرجاع.</p>}
                  {invoices.length > 0 && filteredInvoices.length === 0 && <p className="p-3 text-center text-xs text-gray-600">لا توجد فاتورة مطابقة لمعايير البحث والتاريخ.</p>}
                </div>
              </section>

              {selectedInvoice && (
                <section aria-labelledby="return-invoice-lines-heading" className="space-y-3">
                  <h4 id="return-invoice-lines-heading" className="text-xs font-bold text-gray-800">بنود الفاتورة {selectedInvoice.invoice_number} *</h4>
                  {selectedInvoice.lines.length === 0 ? (
                    <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-bold text-amber-800">لا توجد كميات متبقية للإرجاع في هذه الفاتورة.</p>
                  ) : selectedInvoice.lines.map((line) => {
                    const draft = returnLineDrafts.find((item) => item.original_line_id === line.id);
                    const quantityId = `return-quantity-${line.id}`;
                    const errorId = `${quantityId}-error`;
                    const lineError = lineErrors[line.id];
                    const lineDisplay = getReturnItemDisplay(line.product_name_snap, line.unit_name);
                    return (
                      <article key={line.id} className="rounded-lg border border-gray-200 p-3">
                        <div className="flex items-start gap-2">
                          <input
                            id={`return-line-${line.id}`}
                            type="checkbox"
                            checked={Boolean(draft)}
                            onChange={(event) => {
                              setReturnLineDrafts((current) => event.target.checked
                                ? [...current, { original_line_id: line.id, returned_qty: "", is_damaged: false }]
                                : current.filter((item) => item.original_line_id !== line.id));
                              setLineErrors((current) => {
                                const next = { ...current };
                                delete next[line.id];
                                return next;
                              });
                            }}
                            className="mt-1 h-4 w-4 shrink-0 rounded border-gray-300 text-primary focus:ring-primary"
                          />
                          <label htmlFor={`return-line-${line.id}`} className="min-w-0 flex-1 cursor-pointer text-xs">
                            <span className="block break-words font-bold text-gray-900">{lineDisplay.productName}</span>
                            <span className="mt-1 block break-words text-gray-700">
                              {formatReturnQuantity(line.entered_quantity)} {lineDisplay.unitName} · متبقي {formatReturnQuantity(line.remaining_quantity)} {lineDisplay.unitName} · سعر الوحدة {formatCurrency(line.unit_price_snap)}
                            </span>
                          </label>
                        </div>
                        {draft && (
                          <div className="mt-3 space-y-3 border-t border-gray-100 pt-3">
                            <div>
                              <label htmlFor={quantityId} className="mb-1 block text-xs font-semibold text-gray-700">الكمية المراد إرجاعها ({lineDisplay.unitName}) *</label>
                              <NumericInput
                                id={quantityId}
                                step="0.001"
                                min="0.001"
                                required
                                value={draft.returned_qty}
                                placeholder={`أدخل الكمية بوحدة ${lineDisplay.unitName}`}
                                aria-invalid={Boolean(lineError)}
                                aria-describedby={lineError ? errorId : undefined}
                                onChange={(event) => {
                                  const quantity = event.target.value;
                                  setReturnLineDrafts((current) => current.map((item) => item.original_line_id === line.id ? { ...item, returned_qty: quantity } : item));
                                  setLineErrors((current) => ({
                                    ...current,
                                    [line.id]: quantity && Number(quantity) > line.remaining_quantity
                                      ? `لا يمكن إرجاع أكثر من ${formatReturnQuantity(line.remaining_quantity)} ${lineDisplay.unitName}.`
                                      : "",
                                  }));
                                }}
                                className="w-full border border-gray-300 rounded-lg p-2.5 text-sm focus:outline-hidden focus:border-primary font-mono"
                              />
                              <p className="mt-1 text-[11px] text-gray-600">المتاح: {formatReturnQuantity(line.remaining_quantity)} {lineDisplay.unitName}</p>
                              {lineError && <p id={errorId} role="alert" className="mt-1 text-xs font-bold text-rose-700">{lineError}</p>}
                            </div>
                            <label htmlFor={`return-damaged-${line.id}`} className="flex min-h-8 items-center gap-2 text-xs font-semibold text-amber-900">
                              <input
                                id={`return-damaged-${line.id}`}
                                type="checkbox"
                                checked={draft.is_damaged}
                                onChange={(event) => setReturnLineDrafts((current) => current.map((item) => item.original_line_id === line.id ? { ...item, is_damaged: event.target.checked } : item))}
                                className="h-4 w-4 rounded border-gray-300 text-primary focus:ring-primary"
                              />
                              <span>هذا البند به عيوب أو تالف</span>
                            </label>
                          </div>
                        )}
                      </article>
                    );
                  })}
                </section>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-gray-700 mb-1">
                    طريقة التسوية المالية *
                  </label>
                  <select
                    value={formData.refund_method}
                    onChange={(e) => setFormData({ ...formData, refund_method: e.target.value as any })}
                    className="w-full border border-gray-300 rounded-lg p-2.5 text-sm focus:outline-hidden focus:border-primary bg-white"
                  >
                    <option value="CREDIT">
                      {isSelectedInvoiceFullyPaid
                        ? "إضافة رصيد دائن لحساب العميل (الفاتورة مدفوعة بالكامل)"
                        : "خصم من مديونية الفاتورة / العميل (وإضافة الفائض رصيداً دائناً)"}
                    </option>
                    <option value="CASH">رد نقدي فوري من الخزينة</option>
                  </select>
                  <p className="mt-1 text-[11px] text-gray-500">
                    خيارات التسوية المعتمدة: رد نقدي من الخزينة أو تسوية لحساب العميل (لا يوجد خيار استبدال تلقائي؛ لعمل استبدال يُسجّل مرتجع ثم فاتورة جديدة).
                  </p>
                </div>
              </div>

              <p role="status" aria-live="polite" aria-atomic="true" className="sr-only">
                {formData.refund_method === "CREDIT" && selectedInvoice && refundAmount > 0
                  ? `المديونية المتبقية ${formatCurrency(projectedCustomerBalance)} والرصيد الدائن ${formatCurrency(projectedCustomerCreditBalance)}`
                  : ""}
              </p>
              {formData.refund_method === "CREDIT" && selectedInvoice && refundAmount > 0 && (
                <div className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-3 text-xs text-amber-900 space-y-1">
                  {isSelectedInvoiceFullyPaid ? (
                    <p className="font-bold">هذه الفاتورة مدفوعة بالكامل؛ سيُضاف كامل مبلغ المرتجع ({formatCurrency(refundAmount)}) كرصيد دائن للعميل دون المساس بمديونيات الفواتير الأخرى.</p>
                  ) : (
                    <p className="font-bold">يُخصم المرتجع أولاً من المتبقي على الفاتورة ({formatCurrency(selectedInvoiceDue)})، وما زاد يُضاف كرصيد دائن للعميل.</p>
                  )}
                  <p>المديونية الحالية: <strong>{formatCurrency(selectedInvoice.customer_balance)}</strong> ← المتوقعة: <strong>{formatCurrency(projectedCustomerBalance)}</strong></p>
                  <p>الرصيد الدائن الحالي: <strong>{formatCurrency(selectedInvoice.customer_credit_balance)}</strong> ← المتوقع: <strong className="text-emerald-800">{formatCurrency(projectedCustomerCreditBalance)}</strong></p>
                </div>
              )}

              {formData.refund_method === "CASH" && (
                <div>
                  <label className="block text-xs font-semibold text-gray-700 mb-1">الخزينة *</label>
                  <select
                    value={formData.cashbox_id}
                    onChange={(e) => setFormData({ ...formData, cashbox_id: e.target.value })}
                    className="w-full border border-gray-300 rounded-lg p-2.5 text-sm focus:outline-hidden focus:border-primary bg-white"
                    required
                  >
                    <option value="">اختر خزينة نقدية</option>
                    {cashboxes.map((cashbox) => {
                      const bal = Number(cashbox.current_balance || 0);
                      const disabled = bal <= 0;
                      return (
                        <option key={cashbox.id} value={cashbox.id} disabled={disabled}>
                          {cashbox.name_ar} (الرصيد: {formatCurrency(bal)}){disabled ? " — غير متاح للصرف" : ""}
                        </option>
                      );
                    })}
                  </select>
                  {(() => {
                    const box = cashboxes.find((c) => c.id === formData.cashbox_id);
                    if (!box) return null;
                    const avail = Number(box.current_balance || 0);
                    if (avail > 0 && refund.grossAmount <= avail) return null;
                    return (
                      <p role="alert" className="mt-1.5 rounded-lg border border-rose-300 bg-rose-50 px-3 py-1.5 text-xs font-bold text-rose-800">
                        رصيد «{box.name_ar}» المتاح ({formatCurrency(avail)}) لا يكفي لرد مبلغ {formatCurrency(refund.grossAmount)} نقداً.
                      </p>
                    );
                  })()}
                </div>
              )}

              <div>
                <label htmlFor="return-reason" className="block text-xs font-semibold text-gray-700 mb-1">
                  سبب الإرجاع بالتفصيل (مطلوب للتدقيق الداخلي) *
                </label>
                <textarea
                  id="return-reason"
                  rows={2}
                  required
                  placeholder="مثال: فحص البضاعة بالموقع وكشف تلف الغلاف أو فائض كميات..."
                  value={formData.reason}
                  onChange={(e) => setFormData({ ...formData, reason: e.target.value })}
                  className="w-full border border-gray-300 rounded-lg p-2.5 text-sm focus:outline-hidden focus:border-primary"
                />
              </div>

              {/* Calculation Preview */}
              <div className="bg-gray-50 p-3 rounded-lg border border-gray-200 text-xs space-y-1">
                <div className="flex justify-between text-gray-600">
                  <span>صافي البضاعة المرتجعة:</span>
                  <span className="font-mono">{formatCurrency(refund.netAmount)}</span>
                </div>
                <div className="flex justify-between text-gray-600">
                  <span>ضريبة القيمة المضافة المستردة:</span>
                  <span className="font-mono">{formatCurrency(refund.vatAmount)}</span>
                </div>
                <div className="flex justify-between font-bold text-gray-900 text-sm pt-1 border-t border-gray-200">
                  <span>إجمالي المبلغ المسترد:</span>
                  <span className="font-mono text-primary">{formatCurrency(refund.grossAmount)}</span>
                </div>
                <p className="text-[11px] font-semibold text-gray-600">يُرد للعميل الإجمالي المدفوع فعلياً شاملاً ضريبة القيمة المضافة.</p>
              </div>

              <div className="flex items-center justify-end gap-3 pt-3 border-t border-gray-100">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    setIsModalOpen(false);
                    setActionError("");
                    setActionSuccess("");
                  }}
                >
                  إلغاء
                </Button>
                <Button
                  type="submit"
                  disabled={
                    actionLoading ||
                    Boolean(actionSuccess) ||
                    (formData.refund_method === "CASH" &&
                      (() => {
                        const box = cashboxes.find((c) => c.id === formData.cashbox_id);
                        const avail = Number(box?.current_balance || 0);
                        return Boolean(box) && (avail <= 0 || refund.grossAmount > avail);
                      })())
                  }
                  className="bg-primary hover:bg-primary-hover text-white disabled:opacity-50"
                >
                  {actionLoading ? "جارٍ تسجيل المرتجع..." : actionSuccess ? "تم الاعتماد" : "اعتماد المرتجع وإصدار القيد"}
                </Button>
              </div>
            </form>
          </div>
        </PanelDialog>
      )}

      {voidTarget && canProcessReturn && (
        <PanelDialog
          ariaLabel={`إلغاء إذن المرتجع ${voidTarget.return_number}`}
          onClose={() => {
            if (voidLoading) return;
            setVoidTarget(null);
            setVoidError("");
          }}
          panelClassName="contents"
        >
          <div className="w-full max-w-lg max-h-[calc(100dvh-2rem)] overflow-y-auto rounded-xl border border-gray-200 bg-white shadow-2xl">
            <div className="flex items-center justify-between border-b border-gray-100 bg-gray-50 px-5 py-4">
              <h2 className="text-base font-bold text-gray-900">إلغاء المرتجع {voidTarget.return_number}</h2>
              <button type="button" aria-label="إغلاق" disabled={voidLoading} onClick={() => setVoidTarget(null)} className="rounded p-1 text-gray-500 hover:bg-gray-100 disabled:opacity-50">
                <X className="h-5 w-5" />
              </button>
            </div>
            <form onSubmit={handleVoidReturn} className="space-y-4 p-5">
              <p className="text-sm text-gray-700">سيتم عكس حركة المخزون والتكلفة والتسوية المالية مع الاحتفاظ بالإذن وسجل التدقيق.</p>
              <div>
                <label htmlFor="void-return-reason" className="mb-1 block text-xs font-semibold text-gray-700">سبب الإلغاء *</label>
                <textarea
                  id="void-return-reason"
                  value={voidReason}
                  onChange={(event) => setVoidReason(event.target.value)}
                  minLength={3}
                  maxLength={1000}
                  required
                  rows={3}
                  className="w-full rounded-lg border border-gray-300 p-2.5 text-sm focus:border-primary focus:outline-hidden focus:ring-1 focus:ring-primary"
                />
              </div>
              {voidError && <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-bold text-rose-800">{voidError}</p>}
              <div className="flex justify-end gap-2">
                <Button type="button" variant="secondary" disabled={voidLoading} onClick={() => setVoidTarget(null)}>رجوع</Button>
                <Button type="submit" variant="destructive" disabled={voidLoading || voidReason.trim().length < 3}>
                  <Ban className="h-4 w-4" />
                  <span>{voidLoading ? "جارٍ عكس المرتجع..." : "تأكيد الإلغاء"}</span>
                </Button>
              </div>
            </form>
          </div>
        </PanelDialog>
      )}
    </AppShell>
  );
}
