"use client";

import React, { useEffect, useState } from "react";
import {
  Truck,
  PlusCircle,
  Search,
  Filter,
  CheckCircle2,
  Clock,
  MapPin,
  Phone,
  FileCheck,
  Send,
  AlertCircle,
  X,
  ExternalLink,
  Target,
  Award,
  Wallet,
} from "lucide-react";
import { AppShell } from "@/components/layout/app-shell";
import { StatCard } from "@/components/ui/stat-card";
import { Button } from "@/components/ui/button";
import { NumericInput } from "@/components/ui/numeric-input";
import { PanelDialog } from "@/components/ui/panel-dialog";
import { StatusBadge } from "@/components/ui/status-badge";
import { formatNumber, formatDate, formatCurrency } from "@/lib/utils";
import { createDeliveryOrder, updateDeliveryStatus, createDriverAction, createVehicleAction } from "@/server/actions/delivery";
import { upsertDeliveryTargetAction, settleDeliveryTargetAction } from "@/server/actions/employees";
import { createClient } from "@/lib/supabase/client";
import { useShell } from "@/components/layout/shell-context";
import { hasPermission } from "@/lib/auth/permissions";

interface DeliveryOrderRow {
  id: string;
  delivery_number: string;
  invoice_number: string;
  customer_name: string;
  destination_address: string;
  recipient_phone: string;
  driver_name: string;
  driver_phone: string;
  vehicle_plate: string;
  vehicle_model: string;
  max_payload_tons: number;
  total_weight_tons: number;
  items_summary: string;
  status: "PREPARING" | "DISPATCHED" | "DELIVERED" | "CANCELLED";
  dispatched_at?: string | null;
  delivered_at?: string | null;
  proof_of_delivery_url?: string | null;
  notes?: string | null;
}

interface InvoiceOption {
  id: string;
  invoice_number: string;
  customer_name_snap: string;
  lines: Array<{ id: string; product_name_snap: string; entered_quantity: number; entered_unit_id: string }>;
}
interface VehicleOption { id: string; plate_number: string; model: string }
interface DriverOption { id: string; name_ar: string }

const initialDeliveries: DeliveryOrderRow[] = [];

export default function DeliveryPage() {
  const { userAccess } = useShell();
  const canSettleTargets = hasPermission(userAccess?.roleCode || "", userAccess?.permissions, "finance_payment")
    || hasPermission(userAccess?.roleCode || "", userAccess?.permissions, "admin_manage_users");
  const [deliveries, setDeliveries] = useState<DeliveryOrderRow[]>(initialDeliveries);
  const [searchTerm, setSearchTerm] = useState("");
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [isNewModalOpen, setIsNewModalOpen] = useState(false);
  const [isPodModalOpen, setIsPodModalOpen] = useState(false);
  const [selectedDelivery, setSelectedDelivery] = useState<DeliveryOrderRow | null>(null);
  const [podRecipient, setPodRecipient] = useState("");
  const [podNotes, setPodNotes] = useState("");
  const [deliveryError, setDeliveryError] = useState("");
  const [newOrderError, setNewOrderError] = useState("");
  const [actionLoading, setActionLoading] = useState(false);
  const [deliveryTab, setDeliveryTab] = useState<"ORDERS" | "FLEET" | "TARGETS">("ORDERS");
  const [driverForm, setDriverForm] = useState({ name_ar: "", phone: "", license_number: "" });
  const [vehicleForm, setVehicleForm] = useState({ plate_number: "", model: "", max_payload_tons: 10 });
  const [fleetMessage, setFleetMessage] = useState<{ type: "ok" | "err"; text: string } | null>(null);
  const [targetMonth, setTargetMonth] = useState(() => new Date().toISOString().slice(0, 7));
  const [staffMembers, setStaffMembers] = useState<Array<{ id: string; full_name: string; role_code: string }>>([]);
  const [deliveryTargets, setDeliveryTargets] = useState<any[]>([]);
  const [deliveredByEmp, setDeliveredByEmp] = useState<Record<string, { invoicesCount: number; totalQty: number; totalTons: number }>>({});
  const [targetForm, setTargetForm] = useState({
    employee_id: "",
    target_quantity: 50,
    unit_label: "طن",
    commission_per_unit: 25,
    bonus_amount: 0,
    notes: "",
  });
  const [targetMessage, setTargetMessage] = useState<{ type: "ok" | "err"; text: string } | null>(null);
  const [invoices, setInvoices] = useState<InvoiceOption[]>([]);
  const [assignedInvoices, setAssignedInvoices] = useState<Array<{
    id: string;
    invoice_number: string;
    invoice_date: string;
    customer_name_snap: string;
    delivered_by_name_snap: string;
    total_tons: number;
    lines: Array<{ id: string; product_name_snap: string; entered_quantity: number; entered_unit_id: string }>;
  }>>([]);
  const [vehicles, setVehicles] = useState<VehicleOption[]>([]);
  const [drivers, setDrivers] = useState<DriverOption[]>([]);
  const [deliveryLines, setDeliveryLines] = useState<Array<{ sales_invoice_line_id: string; quantity_to_deliver: number }>>([]);

  // Form State for New Delivery
  const [formData, setFormData] = useState({
    invoice_id: "",
    vehicle_id: "",
    driver_id: "",
    destination_address: "",
    recipient_phone: "",
    items_summary: "",
    total_weight_tons: 0,
    notes: "",
  });

  const loadDeliveryWorkspace = async (monthOverride?: string) => {
    const activeMonth = monthOverride || targetMonth;
    const supabase = createClient();
    const [deliveryResult, invoiceResult, vehicleResult, driverResult, staffResult, targetsResult] = await Promise.all([
      supabase.from("delivery_orders").select("id,delivery_number,destination_address,recipient_phone,status,dispatched_at,delivered_at,proof_of_delivery_url,notes,invoice:sales_invoices(invoice_number,customer_name_snap),vehicle:vehicles(plate_number,model,max_payload_tons),driver:drivers(name_ar,phone),lines:delivery_order_lines(quantity_to_deliver,unit:units(name_ar),product:products(name_ar))").order("created_at", { ascending: false }).limit(100),
      supabase.from("sales_invoices").select("id,invoice_number,invoice_date,customer_name_snap,status,delivered_by_id,delivered_by_name_snap,lines:sales_invoice_lines(id,product_name_snap,entered_quantity,entered_unit_id,base_quantity,weight_kg)").eq("status", "APPROVED").order("invoice_date", { ascending: false }).limit(500),
      supabase.from("vehicles").select("id,plate_number,model").eq("is_active", true).order("plate_number"),
      supabase.from("drivers").select("id,name_ar").eq("is_active", true).order("name_ar"),
      supabase.from("profiles").select("id,full_name,is_active,role:roles(code)").eq("is_active", true).order("full_name"),
      supabase.from("delivery_targets").select("*").eq("period_month", activeMonth).order("created_at", { ascending: false }),
    ]);

    setDeliveries((deliveryResult.data || []).map((d: any) => ({
      id: d.id,
      delivery_number: d.delivery_number,
      invoice_number: d.invoice?.invoice_number || "-",
      customer_name: d.invoice?.customer_name_snap || "عميل",
      destination_address: d.destination_address,
      recipient_phone: d.recipient_phone || "",
      driver_name: d.driver?.name_ar || "-",
      driver_phone: d.driver?.phone || "",
      vehicle_plate: d.vehicle?.plate_number || "-",
      vehicle_model: d.vehicle?.model || "-",
      max_payload_tons: Number(d.vehicle?.max_payload_tons || 0),
      total_weight_tons: (d.lines || []).reduce((sum: number, line: any) => {
        const quantity = Number(line.quantity_to_deliver || 0);
        const unitName = String(line.unit?.name_ar || "");
        if (unitName.includes("شيكارة")) return sum + quantity * 0.05;
        if (unitName.includes("كيلوجرام") || unitName.includes("كجم") || unitName.includes("kg")) return sum + quantity / 1000;
        return sum + quantity;
      }, 0),
      items_summary: (d.lines || []).map((line: any) => line.product?.name_ar).filter(Boolean).join("، ") || "-",
      status: d.status,
      dispatched_at: d.dispatched_at,
      delivered_at: d.delivered_at,
      proof_of_delivery_url: d.proof_of_delivery_url,
      notes: d.notes,
    })));
    const approvedInvoices = (invoiceResult.data || []).filter((invoice: any) => invoice.status === "APPROVED");
    const deliveredInvoiceNumbers = new Set((deliveryResult.data || []).map((d: any) => d.invoice?.invoice_number).filter(Boolean));
    setAssignedInvoices(
      approvedInvoices
        .filter((inv: any) => (inv.delivered_by_id || inv.delivered_by_name_snap) && !deliveredInvoiceNumbers.has(inv.invoice_number))
        .map((inv: any) => ({
          id: inv.id,
          invoice_number: inv.invoice_number,
          invoice_date: inv.invoice_date,
          customer_name_snap: inv.customer_name_snap || "عميل",
          delivered_by_name_snap: inv.delivered_by_name_snap || "مندوب توصيل",
          total_tons: Number(((inv.lines || []).reduce((sum: number, l: any) => {
            const wtKg = Number(l.weight_kg || 0);
            return sum + (wtKg > 0 ? wtKg / 1000 : Number(l.base_quantity || l.entered_quantity || 0));
          }, 0)).toFixed(3)),
          lines: (inv.lines || []).map((line: any) => ({ ...line, entered_quantity: Number(line.entered_quantity || 0) })),
        }))
    );
    setInvoices(approvedInvoices.map((invoice: any) => ({
      id: invoice.id,
      invoice_number: invoice.invoice_number,
      customer_name_snap: invoice.customer_name_snap || "عميل",
      lines: (invoice.lines || []).map((line: any) => ({ ...line, entered_quantity: Number(line.entered_quantity || 0) })),
    })));
    setVehicles(vehicleResult.data || []);
    setDrivers(driverResult.data || []);
    setStaffMembers((staffResult.data || []).map((p: any) => ({
      id: p.id,
      full_name: p.full_name || "موظف",
      role_code: String(p.role?.code || ""),
    })));
    setDeliveryTargets(targetsResult.data || []);

    const stats: Record<string, { invoicesCount: number; totalQty: number; totalTons: number }> = {};
    for (const inv of approvedInvoices) {
      const empId = inv.delivered_by_id as string | null;
      if (!empId) continue;
      if (!String(inv.invoice_date || "").startsWith(activeMonth)) continue;
      if (!stats[empId]) stats[empId] = { invoicesCount: 0, totalQty: 0, totalTons: 0 };
      stats[empId].invoicesCount += 1;
      for (const l of inv.lines || []) {
        const qty = Number(l.entered_quantity ?? l.base_quantity ?? 0);
        const wtKg = Number(l.weight_kg || 0);
        stats[empId].totalQty += qty;
        stats[empId].totalTons += wtKg > 0 ? wtKg / 1000 : Number(l.base_quantity || 0);
      }
    }
    setDeliveredByEmp(stats);
  };

  useEffect(() => {
    void loadDeliveryWorkspace();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [targetMonth]);

  const handleSaveTarget = async (e: React.FormEvent) => {
    e.preventDefault();
    setTargetMessage(null);
    setActionLoading(true);
    const res = await upsertDeliveryTargetAction({
      employee_id: targetForm.employee_id,
      period_month: targetMonth,
      target_quantity: targetForm.target_quantity,
      unit_label: targetForm.unit_label || "طن",
      commission_per_unit: targetForm.commission_per_unit,
      bonus_amount: targetForm.bonus_amount,
      notes: targetForm.notes,
    });
    setActionLoading(false);
    if (!res.success) {
      setTargetMessage({ type: "err", text: res.message });
      return;
    }
    setTargetMessage({ type: "ok", text: "تم حفظ هدف التوصيل للشهر المحدد." });
    setTargetForm((f) => ({ ...f, notes: "" }));
    await loadDeliveryWorkspace();
  };

  const handleSettleTarget = async (target: any, suggestedAmount: number) => {
    setTargetMessage(null);
    const amount = Number(window.prompt(`قيمة العمولة المستحقة للتسوية (المقترحة ${formatCurrency(suggestedAmount)}):`, String(suggestedAmount)));
    if (!Number.isFinite(amount) || amount <= 0) return;
    setActionLoading(true);
    const res = await settleDeliveryTargetAction({
      target_id: target.id,
      amount,
      notes: `تسوية تارجت توصيل شهر ${target.period_month}`,
    });
    setActionLoading(false);
    if (!res.success) {
      setTargetMessage({ type: "err", text: res.message });
      return;
    }
    setTargetMessage({ type: "ok", text: "تم اعتماد التسوية وإضافة العمولة إلى حساب الموظف المالي." });
    await loadDeliveryWorkspace();
  };

  const filteredDeliveries = deliveries.filter((item) => {
    const matchesSearch =
      item.delivery_number.toLowerCase().includes(searchTerm.toLowerCase()) ||
      item.invoice_number.toLowerCase().includes(searchTerm.toLowerCase()) ||
      item.customer_name.includes(searchTerm) ||
      item.driver_name.includes(searchTerm) ||
      item.vehicle_plate.includes(searchTerm);

    const matchesStatus = statusFilter === "ALL" || item.status === statusFilter;
    return matchesSearch && matchesStatus;
  });

  const preparingCount = deliveries.filter((d) => d.status === "PREPARING").length;
  const dispatchedCount = deliveries.filter((d) => d.status === "DISPATCHED").length;
  const deliveredCount = deliveries.filter((d) => d.status === "DELIVERED").length;
  const totalTons = deliveries.reduce((sum, d) => sum + d.total_weight_tons, 0);

  const handleDispatch = async (delivery: DeliveryOrderRow) => {
    setActionLoading(true);
    try {
      const res = await updateDeliveryStatus({ delivery_id: delivery.id, status: "DISPATCHED" });
      if (!res.success) {
        alert(res.message);
        return;
      }
      await loadDeliveryWorkspace();
    } catch (error) {
      alert(error instanceof Error ? error.message : "فشل تحديث حالة التوصيل.");
    } finally {
      setActionLoading(false);
    }
  };

  const handleConfirmPod = async () => {
    if (!selectedDelivery) return;
    if (podRecipient.trim().length < 3) {
      setDeliveryError("أدخل اسم المستلم ووظيفته أو صفته بالموقع.");
      return;
    }
    setDeliveryError("");
    setActionLoading(true);
    try {
      const note = `المستلم: ${podRecipient.trim()}${podNotes.trim() ? ` | ${podNotes.trim()}` : ""}`;
      const res = await updateDeliveryStatus({
        delivery_id: selectedDelivery.id,
        status: "DELIVERED",
        notes: note,
      });
      if (!res.success) {
        setDeliveryError(res.message);
        return;
      }
      setIsPodModalOpen(false);
      await loadDeliveryWorkspace();
    } catch (error) {
      setDeliveryError(error instanceof Error ? error.message : "فشل تسجيل التسليم.");
    } finally {
      setActionLoading(false);
    }
  };

  const handleCreateDelivery = async (e: React.FormEvent) => {
    e.preventDefault();
    setNewOrderError("");
    if (!formData.invoice_id || !formData.destination_address.trim()) {
      setNewOrderError("يرجى اختيار فاتورة معتمدة وإدخال عنوان التسليم.");
      return;
    }
    if (!formData.vehicle_id) {
      setNewOrderError("يجب اختيار الشاحنة والمركبة قبل حفظ أمر التوصيل (أو أضف شاحنة من تبويب الأسطول).");
      return;
    }
    if (!formData.driver_id) {
      setNewOrderError("يجب اختيار السائق المعتمد قبل حفظ أمر التوصيل (أو أضف سائقاً من تبويب الأسطول).");
      return;
    }
    const lines = deliveryLines.filter((line) => line.quantity_to_deliver > 0);
    if (lines.length === 0) {
      setNewOrderError("يرجى إدخال كمية واحدة على الأقل للتوصيل.");
      return;
    }
    setActionLoading(true);
    try {
      const res = await createDeliveryOrder({
        sales_invoice_id: formData.invoice_id,
        vehicle_id: formData.vehicle_id,
        driver_id: formData.driver_id,
        destination_address: formData.destination_address,
        recipient_phone: formData.recipient_phone || null,
        notes: formData.notes || null,
        lines,
      });
      if (!res.success) {
        setNewOrderError(res.message);
        return;
      }
      setIsNewModalOpen(false);
      await loadDeliveryWorkspace();
    } catch (error) {
      setNewOrderError(error instanceof Error ? error.message : "فشل إنشاء أمر التوصيل.");
    } finally {
      setActionLoading(false);
    }
  };

  return (
    <AppShell
      breadcrumbs={[
        { label: "الرئيسية", href: "/" },
        { label: "الخدمات اللوجستية والتوصيل" },
      ]}
    >
      <div className="space-y-6">
        {/* Header */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold text-gray-900 flex items-center gap-2">
              <Truck className="w-7 h-7 text-primary" />
              الخدمات اللوجستية وإدارة أسطول النقل والتوصيل
            </h1>
            <p className="text-sm text-gray-500 mt-1">
              جدولة شاحنات التوصيل، متابعة خروج الشحنات للمواقع، وتسجيل ملاحظات التسليم
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-xl border border-gray-200 bg-white p-1 shadow-xs">
              <button
                type="button"
                onClick={() => setDeliveryTab("ORDERS")}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors ${deliveryTab === "ORDERS" ? "bg-primary text-white" : "text-gray-600 hover:bg-gray-50"}`}
              >
                أوامر التوصيل ({deliveries.length}){assignedInvoices.length > 0 ? ` · فواتير مسندة (${assignedInvoices.length})` : ""}
              </button>
              <button
                type="button"
                onClick={() => setDeliveryTab("FLEET")}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors flex items-center gap-1 ${deliveryTab === "FLEET" ? "bg-primary text-white" : "text-gray-600 hover:bg-gray-50"}`}
              >
                <Truck className="w-3.5 h-3.5" />
                <span>الأسطول (السائقين والشاحنات)</span>
              </button>
              {canSettleTargets && (
                <button
                  type="button"
                  onClick={() => setDeliveryTab("TARGETS")}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors flex items-center gap-1 ${deliveryTab === "TARGETS" ? "bg-primary text-white" : "text-gray-600 hover:bg-gray-50"}`}
                >
                  <Target className="w-3.5 h-3.5" />
                  <span>تارجت وتسوية المناديب</span>
                </button>
              )}
            </div>
            <Button
              onClick={() => { setNewOrderError(""); setIsNewModalOpen(true); }}
              className="flex items-center gap-2 bg-primary hover:bg-primary-hover text-white shadow-sm"
            >
              <PlusCircle className="w-5 h-5" />
              <span>أمر توصيل جديد</span>
            </Button>
          </div>
        </div>

        {/* KPIs */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <StatCard
            title="أوامر قيد التجهيز"
            value={preparingCount}
            subtitle="جاري التحميل بالمستودع"
            icon={Clock}
            color="warning"
          />
          <StatCard
            title="شحنات في الطريق"
            value={dispatchedCount}
            subtitle="متوجهة لمواقع العملاء"
            icon={Truck}
            color="primary"
          />
          <StatCard
            title="شحنات تم تسليمها اليوم"
            value={deliveredCount}
            subtitle="مسجلة بملاحظات التسليم"
            icon={CheckCircle2}
            color="success"
          />
          <StatCard
            title="إجمالي الحمولة المنقولة"
            value={`${formatNumber(totalTons, 1)} طن`}
            subtitle="حديد وأسمنت ورمل"
            icon={FileCheck}
            color="neutral"
          />
        </div>

        {deliveryTab === "ORDERS" && (
          <>

        {/* Filter & Search Bar */}
        <div className="bg-white p-4 rounded-xl border border-gray-200 shadow-xs flex flex-col md:flex-row items-center justify-between gap-4">
          <div className="relative flex-1 w-full">
            <Search className="w-4 h-4 text-gray-400 absolute right-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              placeholder="بحث برقم التوصيل، الفاتورة، العميل، السائق، أو رقم اللوحة..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="w-full pr-9 pl-4 py-2 border border-gray-300 rounded-lg text-sm focus:outline-hidden focus:border-primary focus:ring-1 focus:ring-primary"
            />
          </div>

          <div className="flex items-center gap-2 w-full md:w-auto">
            <Filter className="w-4 h-4 text-gray-400" />
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-hidden focus:border-primary bg-white min-w-[160px]"
            >
              <option value="ALL">جميع الحالات</option>
              <option value="PREPARING">قيد التجهيز بالمستودع</option>
              <option value="DISPATCHED">في الطريق بالموقع</option>
              <option value="DELIVERED">تم التسليم بنجاح</option>
              <option value="CANCELLED">ملغية</option>
            </select>
          </div>
        </div>

        {/* Delivery Orders List */}
        <div className="space-y-4">
          {filteredDeliveries.map((delivery) => (
            <div
              key={delivery.id}
              className="bg-white rounded-xl border border-gray-200 shadow-xs p-5 hover:border-gray-300 transition-all"
            >
              <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-gray-100 pb-4">
                <div className="flex flex-wrap items-center gap-3">
                  <div className="w-10 h-10 rounded-lg bg-orange-50 border border-orange-100 flex items-center justify-center text-primary font-bold">
                    <Truck className="w-5 h-5" />
                  </div>
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-bold text-gray-900 text-lg">
                        {delivery.delivery_number}
                      </span>
                      <span className="text-xs text-gray-500 bg-gray-100 px-2 py-0.5 rounded-full font-mono">
                        فاتورة: {delivery.invoice_number}
                      </span>
                      <StatusBadge status={delivery.status} />
                    </div>
                    <div className="text-sm font-semibold text-gray-800 mt-0.5">
                      {delivery.customer_name}
                    </div>
                  </div>
                </div>

                {/* Actions */}
                <div className="flex items-center gap-2">
                  {delivery.status === "PREPARING" && (
                    <Button
                      onClick={() => handleDispatch(delivery)}
                      disabled={actionLoading}
                      className="bg-blue-600 hover:bg-blue-700 text-white text-xs px-3 py-1.5 flex items-center gap-1.5"
                    >
                      <Send className="w-4 h-4" />
                      <span>خروج الشحنة</span>
                    </Button>
                  )}

                  {delivery.status === "DISPATCHED" && (
                    <Button
                      onClick={() => {
                        setSelectedDelivery(delivery);
                        setPodRecipient("");
                        setPodNotes("");
                        setDeliveryError("");
                        setIsPodModalOpen(true);
                      }}
                      disabled={actionLoading}
                      className="bg-emerald-600 hover:bg-emerald-700 text-white text-xs px-3 py-1.5 flex items-center gap-1.5"
                    >
                      <CheckCircle2 className="w-4 h-4" />
                      <span>تسجيل التسليم بالموقع</span>
                    </Button>
                  )}

                  {delivery.status === "DELIVERED" && (
                    <span className="inline-flex items-center gap-1 text-xs text-emerald-700 bg-emerald-50 px-2.5 py-1 rounded-md border border-emerald-200 font-medium">
                      <FileCheck className="w-4 h-4" />
                      {delivery.notes ? "تم التسليم بملاحظات" : "تم التسليم"}
                    </span>
                  )}
                </div>
              </div>

              {/* Delivery Details Grid */}
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4 pt-4 text-xs">
                {/* Destination */}
                <div className="space-y-1">
                  <div className="text-gray-500 font-medium flex items-center gap-1">
                    <MapPin className="w-3.5 h-3.5 text-red-500" />
                    <span>وجهة التسليم والموقع:</span>
                  </div>
                  <div className="text-gray-900 font-medium pr-4 leading-relaxed">
                    {delivery.destination_address}
                  </div>
                  {delivery.recipient_phone && (
                    <div className="text-gray-600 flex items-center gap-1 pr-4">
                      <Phone className="w-3 h-3 text-gray-400" />
                      <span dir="ltr">{delivery.recipient_phone}</span>
                    </div>
                  )}
                </div>

                {/* Driver & Vehicle */}
                <div className="space-y-1">
                  <div className="text-gray-500 font-medium flex items-center gap-1">
                    <Truck className="w-3.5 h-3.5 text-blue-500" />
                    <span>الشاحنة والسائق:</span>
                  </div>
                  <div className="text-gray-900 font-semibold pr-4">
                    {delivery.driver_name}
                  </div>
                  <div className="text-gray-600 pr-4">
                    {delivery.vehicle_model} ({delivery.vehicle_plate})
                  </div>
                  <div className="text-gray-500 pr-4">
                    حمولة الشاحنة: {delivery.max_payload_tons} طن | هاتف: {delivery.driver_phone}
                  </div>
                </div>

                {/* Cargo */}
                <div className="space-y-1">
                  <div className="text-gray-500 font-medium flex items-center gap-1">
                    <FileCheck className="w-3.5 h-3.5 text-amber-500" />
                    <span>حمولة النقل (الوزن: {delivery.total_weight_tons} طن):</span>
                  </div>
                  <div className="text-gray-800 font-medium pr-4 bg-gray-50 p-2 rounded-md border border-gray-100">
                    {delivery.items_summary}
                  </div>
                </div>

                {/* Timestamps & Notes */}
                <div className="space-y-1">
                  <div className="text-gray-500 font-medium flex items-center gap-1">
                    <Clock className="w-3.5 h-3.5 text-gray-400" />
                    <span>التوقيت والملاحظات:</span>
                  </div>
                  {delivery.dispatched_at && (
                    <div className="text-gray-700 pr-4">
                      انطلاق: {formatDate(delivery.dispatched_at)}
                    </div>
                  )}
                  {delivery.delivered_at && (
                    <div className="text-emerald-700 font-medium pr-4">
                      تسليم: {formatDate(delivery.delivered_at)}
                    </div>
                  )}
                  {delivery.notes && (
                    <div className="text-gray-500 italic pr-4 mt-1">
                      &quot;{delivery.notes}&quot;
                    </div>
                  )}
                </div>
              </div>
            </div>
          ))}

          {filteredDeliveries.length === 0 && (
            <div className="bg-white rounded-xl border border-gray-200 p-12 text-center text-gray-500">
              <Truck className="w-12 h-12 text-gray-300 mx-auto mb-3" />
              <p className="text-base font-semibold">لا توجد أوامر توصيل مطابقة للبحث</p>
              <p className="text-xs text-gray-400 mt-1">
                {assignedInvoices.length > 0
                  ? `توجد ${assignedInvoices.length} فاتورة معتمدة مسندة لمندوب توصيل بدون أمر توصيل منفصل (ظاهرة أدناه).`
                  : "لا توجد أوامر توصيل فعلية"}
              </p>
            </div>
          )}

          {assignedInvoices.length > 0 && (
            <section className="bg-white rounded-xl border border-amber-200 p-5 shadow-xs space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-amber-100 pb-2">
                <div>
                  <h2 className="text-sm font-extrabold text-gray-900">فواتير معتمدة مسندة لمندوب توصيل (بدون أمر توصيل منفصل)</h2>
                  <p className="text-[11px] text-gray-500">هذه الفواتير مسجّل عليها اسم المندوب في الفاتورة ويمكن إنشاء أمر شحن وتتبّع لها مباشرة</p>
                </div>
                <span className="rounded-full bg-amber-50 border border-amber-200 px-2.5 py-0.5 text-xs font-bold text-amber-800">{assignedInvoices.length} فاتورة</span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-right text-xs">
                  <thead className="bg-gray-50 text-gray-600 border-b">
                    <tr>
                      <th className="p-2.5">رقم الفاتورة</th>
                      <th className="p-2.5">التاريخ</th>
                      <th className="p-2.5">العميل</th>
                      <th className="p-2.5">مندوب التوصيل</th>
                      <th className="p-2.5 text-center">الحمولة التقديرية</th>
                      <th className="p-2.5 text-center">إجراء</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {assignedInvoices.map((inv) => (
                      <tr key={inv.id} className="hover:bg-gray-50">
                        <td className="p-2.5 font-mono font-bold">{inv.invoice_number}</td>
                        <td className="p-2.5">{formatDate(inv.invoice_date)}</td>
                        <td className="p-2.5 font-bold">{inv.customer_name_snap}</td>
                        <td className="p-2.5">{inv.delivered_by_name_snap}</td>
                        <td className="p-2.5 text-center font-mono">{formatNumber(inv.total_tons, 2)} طن</td>
                        <td className="p-2.5 text-center">
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => {
                              setFormData((f) => ({ ...f, invoice_id: inv.id }));
                              setDeliveryLines(inv.lines.map((l) => ({ sales_invoice_line_id: l.id, quantity_to_deliver: l.entered_quantity })));
                              setNewOrderError("");
                              setIsNewModalOpen(true);
                            }}
                          >
                            إنشاء أمر توصيل
                          </Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}
        </div>
          </>
        )}

        {deliveryTab === "FLEET" && (
          <div className="space-y-6">
            {fleetMessage && (
              <div
                role={fleetMessage.type === "err" ? "alert" : "status"}
                className={`rounded-xl border px-4 py-3 text-xs font-bold ${
                  fleetMessage.type === "err"
                    ? "border-rose-200 bg-rose-50 text-rose-800"
                    : "border-emerald-200 bg-emerald-50 text-emerald-800"
                }`}
              >
                {fleetMessage.text}
              </div>
            )}

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  setActionLoading(true);
                  setFleetMessage(null);
                  const res = await createDriverAction({
                    name_ar: driverForm.name_ar,
                    phone: driverForm.phone,
                    license_number: driverForm.license_number || null,
                  });
                  setActionLoading(false);
                  if (!res.success) {
                    setFleetMessage({ type: "err", text: res.message });
                    return;
                  }
                  setDriverForm({ name_ar: "", phone: "", license_number: "" });
                  setFleetMessage({ type: "ok", text: res.message || "تمت إضافة السائق بنجاح." });
                  await loadDeliveryWorkspace();
                }}
                className="bg-white rounded-xl border border-gray-200 p-5 space-y-3 text-xs shadow-xs"
              >
                <h2 className="text-sm font-extrabold text-gray-900 border-b pb-2">إضافة سائق معتمد</h2>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block font-bold mb-1">اسم السائق *</label>
                    <input required value={driverForm.name_ar} onChange={(e) => setDriverForm({ ...driverForm, name_ar: e.target.value })} placeholder="مثال: محمود أحمد" className="w-full h-9 px-2.5 border rounded-lg" />
                  </div>
                  <div>
                    <label className="block font-bold mb-1">رقم الهاتف *</label>
                    <input required dir="ltr" value={driverForm.phone} onChange={(e) => setDriverForm({ ...driverForm, phone: e.target.value })} placeholder="01001234567" className="w-full h-9 px-2.5 border rounded-lg" />
                  </div>
                </div>
                <div>
                  <label className="block font-bold mb-1">رقم رخصة القيادة (اختياري)</label>
                  <input value={driverForm.license_number} onChange={(e) => setDriverForm({ ...driverForm, license_number: e.target.value })} className="w-full h-9 px-2.5 border rounded-lg" />
                </div>
                <Button type="submit" disabled={actionLoading}>حفظ السائق</Button>
                <div className="pt-2 border-t space-y-1">
                  <strong className="block text-gray-700">السائقون المسجلون ({drivers.length})</strong>
                  {drivers.length === 0 ? <p className="text-muted">لا يوجد سائقون مسجلون بعد.</p> : drivers.map((d) => (
                    <div key={d.id} className="flex justify-between rounded bg-gray-50 px-2.5 py-1.5 font-bold">
                      <span>{d.name_ar}</span>
                    </div>
                  ))}
                </div>
              </form>

              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  setActionLoading(true);
                  setFleetMessage(null);
                  const res = await createVehicleAction({
                    plate_number: vehicleForm.plate_number,
                    model: vehicleForm.model,
                    max_payload_tons: vehicleForm.max_payload_tons,
                  });
                  setActionLoading(false);
                  if (!res.success) {
                    setFleetMessage({ type: "err", text: res.message });
                    return;
                  }
                  setVehicleForm({ plate_number: "", model: "", max_payload_tons: 10 });
                  setFleetMessage({ type: "ok", text: res.message || "تمت إضافة الشاحنة بنجاح." });
                  await loadDeliveryWorkspace();
                }}
                className="bg-white rounded-xl border border-gray-200 p-5 space-y-3 text-xs shadow-xs"
              >
                <h2 className="text-sm font-extrabold text-gray-900 border-b pb-2">إضافة شاحنة / مركبة نقل</h2>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block font-bold mb-1">رقم اللوحة *</label>
                    <input required value={vehicleForm.plate_number} onChange={(e) => setVehicleForm({ ...vehicleForm, plate_number: e.target.value })} placeholder="ق ل ي 8834" className="w-full h-9 px-2.5 border rounded-lg font-bold" />
                  </div>
                  <div>
                    <label className="block font-bold mb-1">الموديل / النوع *</label>
                    <input required value={vehicleForm.model} onChange={(e) => setVehicleForm({ ...vehicleForm, model: e.target.value })} placeholder="جامبو / تريلا" className="w-full h-9 px-2.5 border rounded-lg" />
                  </div>
                  <div>
                    <label className="block font-bold mb-1">الحمولة القصوى (طن) *</label>
                    <NumericInput required min="0.5" step="0.5" value={vehicleForm.max_payload_tons} onChange={(e) => setVehicleForm({ ...vehicleForm, max_payload_tons: Number(e.target.value) })} className="w-full h-9 px-2.5 border rounded-lg font-bold" />
                  </div>
                </div>
                <Button type="submit" disabled={actionLoading}>حفظ الشاحنة</Button>
                <div className="pt-2 border-t space-y-1">
                  <strong className="block text-gray-700">الشاحنات المسجلة ({vehicles.length})</strong>
                  {vehicles.length === 0 ? <p className="text-muted">لا توجد شاحنات مسجلة بعد.</p> : vehicles.map((v) => (
                    <div key={v.id} className="flex justify-between rounded bg-gray-50 px-2.5 py-1.5 font-bold">
                      <span>{v.plate_number} — {v.model}</span>
                    </div>
                  ))}
                </div>
              </form>
            </div>
          </div>
        )}

        {deliveryTab === "TARGETS" && canSettleTargets && (
          <div className="space-y-6">
            <div className="bg-white rounded-xl border border-gray-200 p-5 shadow-xs space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-base font-bold text-gray-900 flex items-center gap-2">
                    <Award className="w-5 h-5 text-primary" />
                    تحديد تارجت التوصيل الشهري (بالكمية / الطن)
                  </h2>
                  <p className="text-xs text-gray-500 mt-0.5">يتم ربط فواتير المبيعات باسم المندوب الذي قام بالتوصيل ومحاسبته بناءً على ما نفّذه فعلياً</p>
                </div>
                <div className="flex items-center gap-2">
                  <label className="text-xs font-bold text-gray-600">الشهر:</label>
                  <input
                    type="month"
                    dir="ltr"
                    value={targetMonth}
                    onChange={(e) => setTargetMonth(e.target.value)}
                    className="border border-gray-300 rounded-lg px-3 py-1.5 text-sm font-mono"
                  />
                </div>
              </div>

              {targetMessage && (
                <div className={`rounded-lg px-4 py-2.5 text-sm font-bold border ${targetMessage.type === "ok" ? "bg-emerald-50 text-emerald-800 border-emerald-200" : "bg-rose-50 text-rose-800 border-rose-200"}`}>
                  {targetMessage.text}
                </div>
              )}

              <form onSubmit={handleSaveTarget} className="grid grid-cols-1 md:grid-cols-6 gap-3 items-end">
                <div className="md:col-span-2">
                  <label className="block text-xs font-bold text-gray-700 mb-1">مندوب التوصيل *</label>
                  <select
                    required
                    value={targetForm.employee_id}
                    onChange={(e) => setTargetForm((f) => ({ ...f, employee_id: e.target.value }))}
                    className="w-full border border-gray-300 rounded-lg p-2 text-sm bg-white"
                  >
                    <option value="">اختر المندوب أو الموظف...</option>
                    {staffMembers.map((emp) => (
                      <option key={emp.id} value={emp.id}>
                        {emp.full_name} {emp.role_code === "DELIVERY" ? "(مندوب توصيل)" : emp.role_code ? `(${emp.role_code})` : ""}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-bold text-gray-700 mb-1">التارجت المطلوب *</label>
                  <NumericInput
                    step="0.01"
                    min="0"
                    value={targetForm.target_quantity}
                    onChange={(e) => setTargetForm((f) => ({ ...f, target_quantity: Number(e.target.value) || 0 }))}
                    className="w-full border border-gray-300 rounded-lg p-2 text-sm font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-gray-700 mb-1">عمولة الوحدة (ج.م)</label>
                  <NumericInput
                    step="0.5"
                    min="0"
                    value={targetForm.commission_per_unit}
                    onChange={(e) => setTargetForm((f) => ({ ...f, commission_per_unit: Number(e.target.value) || 0 }))}
                    className="w-full border border-gray-300 rounded-lg p-2 text-sm font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-gray-700 mb-1">حافز تحقيق التارجت</label>
                  <NumericInput
                    step="10"
                    min="0"
                    value={targetForm.bonus_amount}
                    onChange={(e) => setTargetForm((f) => ({ ...f, bonus_amount: Number(e.target.value) || 0 }))}
                    className="w-full border border-gray-300 rounded-lg p-2 text-sm font-mono"
                  />
                </div>
                <div>
                  <Button type="submit" disabled={actionLoading} className="w-full bg-primary hover:bg-primary-hover text-white">
                    حفظ التارجت
                  </Button>
                </div>
              </form>
            </div>

            <div className="bg-white rounded-xl border border-gray-200 shadow-xs overflow-hidden">
              <div className="px-5 py-3 border-b border-gray-100 bg-gray-50 flex items-center justify-between">
                <h3 className="text-sm font-bold text-gray-900">أداء وتسوية مناديب التوصيل لشهر <bdi dir="ltr">{targetMonth}</bdi></h3>
                <span className="text-xs text-gray-500">تُسجَّل التسوية كعمولة في حساب الموظف المالي</span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-right text-sm">
                  <thead className="bg-gray-50 text-xs text-gray-600 border-b border-gray-200">
                    <tr>
                      <th className="py-3 px-4">المندوب</th>
                      <th className="py-3 px-4">الفواتير المنفذة</th>
                      <th className="py-3 px-4">الكمية المنفذة فعلياً</th>
                      <th className="py-3 px-4">الوزن الموصل (طن)</th>
                      <th className="py-3 px-4">التارجت المطلوب</th>
                      <th className="py-3 px-4">المستحق المقترح</th>
                      <th className="py-3 px-4">الحالة</th>
                      <th className="py-3 px-4">إجراء</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {deliveryTargets.map((t) => {
                      const emp = staffMembers.find((s) => s.id === t.employee_id);
                      const stat = deliveredByEmp[t.employee_id] || { invoicesCount: 0, totalQty: 0, totalTons: 0 };
                      const actualMetric = stat.totalTons > 0 ? stat.totalTons : stat.totalQty;
                      const reached = Number(t.target_quantity || 0) > 0 && actualMetric >= Number(t.target_quantity || 0);
                      const suggested = Math.round((actualMetric * Number(t.commission_per_unit || 0) + (reached ? Number(t.bonus_amount || 0) : 0)) * 100) / 100;
                      return (
                        <tr key={t.id} className="hover:bg-gray-50/60">
                          <td className="py-3 px-4 font-bold text-gray-900">{emp?.full_name || "موظف"}</td>
                          <td className="py-3 px-4 font-mono">{stat.invoicesCount} فاتورة</td>
                          <td className="py-3 px-4 font-mono">{formatNumber(stat.totalQty, 2)}</td>
                          <td className="py-3 px-4 font-mono text-primary font-bold">{formatNumber(stat.totalTons, 3)} طن</td>
                          <td className="py-3 px-4 font-mono">{formatNumber(Number(t.target_quantity || 0), 2)} {t.unit_label || "طن"}</td>
                          <td className="py-3 px-4 font-mono font-bold text-emerald-700">{formatCurrency(suggested)}</td>
                          <td className="py-3 px-4">
                            {t.status === "SETTLED" ? (
                              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-bold text-emerald-800">
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                تمّت التسوية ({formatCurrency(Number(t.settled_amount || 0))})
                              </span>
                            ) : (
                              <span className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-bold ${reached ? "bg-amber-100 text-amber-800" : "bg-gray-100 text-gray-700"}`}>
                                {reached ? "حقق التارجت - جاهز للتسوية" : "قيد التنفيذ"}
                              </span>
                            )}
                          </td>
                          <td className="py-3 px-4">
                            {t.status !== "SETTLED" && (
                              <Button
                                size="sm"
                                variant="outline"
                                disabled={actionLoading}
                                onClick={() => handleSettleTarget(t, suggested)}
                                className="text-xs flex items-center gap-1 border-emerald-300 text-emerald-700 hover:bg-emerald-50"
                              >
                                <Wallet className="w-3.5 h-3.5" />
                                تسوية للحساب
                              </Button>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                    {deliveryTargets.length === 0 && (
                      <tr>
                        <td colSpan={8} className="py-8 text-center text-sm text-gray-400">
                          لا توجد أهداف مسجلة لهذا الشهر بعد — أضف تارجت لمندوب التوصيل بالأعلى، وستظهر الفواتير المنسوبة إليه تلقائياً.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* New Delivery Modal */}
      {isNewModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-xs p-4">
          <div className="bg-white rounded-2xl border border-gray-200 shadow-2xl w-full max-w-xl overflow-hidden animate-in fade-in zoom-in-95">
            <div className="flex items-center justify-between p-5 border-b border-gray-100 bg-gray-50/50">
              <div className="flex items-center gap-2">
                <Truck className="w-5 h-5 text-primary" />
                <h3 className="font-bold text-gray-900 text-lg">إنشاء أمر توصيل ونقل جديد</h3>
              </div>
              <button
                onClick={() => setIsNewModalOpen(false)}
                className="text-gray-400 hover:text-gray-600 p-1 rounded-lg"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleCreateDelivery} className="p-6 space-y-4">
              {newOrderError && <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-bold text-rose-800">{newOrderError}</p>}
              <div>
                <label className="block text-xs font-semibold text-gray-700 mb-1">
                  فاتورة المبيعات المعتمدة *
                </label>
                <select
                  value={formData.invoice_id}
                  onChange={(e) => {
                    const invoice = invoices.find((item) => item.id === e.target.value);
                    setFormData({ ...formData, invoice_id: e.target.value, items_summary: "" });
                    setDeliveryLines((invoice?.lines || []).map((line) => ({
                      sales_invoice_line_id: line.id,
                      quantity_to_deliver: 0,
                    })));
                  }}
                  className="w-full border border-gray-300 rounded-lg p-2.5 text-sm focus:outline-hidden focus:border-primary bg-white"
                  required
                >
                  <option value="">اختر فاتورة معتمدة</option>
                  {invoices.map((invoice) => <option key={invoice.id} value={invoice.id}>{invoice.invoice_number} - {invoice.customer_name_snap}</option>)}
                </select>
              </div>

              {deliveryLines.length > 0 && (
                <div className="space-y-2 rounded-lg border border-gray-200 bg-gray-50 p-3">
                  <p className="text-xs font-bold text-gray-700">كميات البنود المطلوب توصيلها</p>
                  {deliveryLines.map((line, index) => {
                    const selectedInvoice = invoices.find((invoice) => invoice.id === formData.invoice_id);
                    const invoiceLine = selectedInvoice?.lines.find((item) => item.id === line.sales_invoice_line_id);
                    return (
                      <div key={line.sales_invoice_line_id} className="grid grid-cols-[1fr_110px] items-center gap-3">
                        <span className="text-xs text-gray-700">
                          {invoiceLine?.product_name_snap || "صنف"} <span className="text-gray-400">({invoiceLine?.entered_quantity || 0})</span>
                        </span>
                        <NumericInput
                          step="0.001"
                          min="0"
                          value={line.quantity_to_deliver}
                          onChange={(e) => {
                            const next = [...deliveryLines];
                            next[index] = { ...next[index], quantity_to_deliver: Number(e.target.value) };
                            setDeliveryLines(next);
                          }}
                          className="w-full border border-gray-300 rounded-lg p-2 text-sm font-mono"
                        />
                      </div>
                    );
                  })}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-gray-700 mb-1">
                    الشاحنة والمركبة *
                  </label>
                  <select
                    value={formData.vehicle_id}
                    onChange={(e) => setFormData({ ...formData, vehicle_id: e.target.value })}
                    className="w-full border border-gray-300 rounded-lg p-2.5 text-sm focus:outline-hidden focus:border-primary bg-white"
                  >
                    <option value="">بدون تحديد مركبة</option>
                    {vehicles.map((vehicle) => <option key={vehicle.id} value={vehicle.id}>{vehicle.plate_number} - {vehicle.model}</option>)}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-gray-700 mb-1">
                    السائق المعتمد *
                  </label>
                  <select
                    value={formData.driver_id}
                    onChange={(e) => setFormData({ ...formData, driver_id: e.target.value })}
                    className="w-full border border-gray-300 rounded-lg p-2.5 text-sm focus:outline-hidden focus:border-primary bg-white"
                  >
                    <option value="">بدون تحديد سائق</option>
                    {drivers.map((driver) => <option key={driver.id} value={driver.id}>{driver.name_ar}</option>)}
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-gray-700 mb-1">
                  عنوان الموقع وجهة التسليم *
                </label>
                <input
                  type="text"
                  required
                  placeholder="مثال: التجمع الخامس، كمبوند النرجس، قطعة رقم 18B"
                  value={formData.destination_address}
                  onChange={(e) => setFormData({ ...formData, destination_address: e.target.value })}
                  className="w-full border border-gray-300 rounded-lg p-2.5 text-sm focus:outline-hidden focus:border-primary"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-gray-700 mb-1">
                    هاتف مستلم الموقع
                  </label>
                  <input
                    type="text"
                    dir="ltr"
                    placeholder="010XXXXXXXX"
                    value={formData.recipient_phone}
                    onChange={(e) => setFormData({ ...formData, recipient_phone: e.target.value })}
                    className="w-full border border-gray-300 rounded-lg p-2.5 text-sm focus:outline-hidden focus:border-primary"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-gray-700 mb-1">
                    الوزن الإجمالي للشحنة (طن)
                  </label>
                  <NumericInput
                    step="0.1"
                    min="0.1"
                    value={formData.total_weight_tons}
                    onChange={(e) => setFormData({ ...formData, total_weight_tons: Number(e.target.value) })}
                    className="w-full border border-gray-300 rounded-lg p-2.5 text-sm focus:outline-hidden focus:border-primary font-mono"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-gray-700 mb-1">
                  بيان البضاعة المشحونة
                </label>
                <input
                  type="text"
                  value={formData.items_summary}
                  onChange={(e) => setFormData({ ...formData, items_summary: e.target.value })}
                  className="w-full border border-gray-300 rounded-lg p-2.5 text-sm focus:outline-hidden focus:border-primary"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-gray-700 mb-1">
                  تعليمات وملاحظات التسليم
                </label>
                <textarea
                  rows={2}
                  placeholder="تعليمات التعتيق والتفريغ، مواعيد الورشة، إلخ..."
                  value={formData.notes}
                  onChange={(e) => setFormData({ ...formData, notes: e.target.value })}
                  className="w-full border border-gray-300 rounded-lg p-2.5 text-sm focus:outline-hidden focus:border-primary"
                />
              </div>

              <div className="flex items-center justify-end gap-3 pt-3 border-t border-gray-100">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setIsNewModalOpen(false)}
                >
                  إلغاء
                </Button>
                <Button type="submit" className="bg-primary hover:bg-primary-hover text-white">
                  تأكيد وحفظ أمر التوصيل
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delivery Completion Modal */}
      {isPodModalOpen && selectedDelivery && (
        <PanelDialog
          ariaLabel="تسجيل التسليم"
          onClose={() => {
            if (!actionLoading) setIsPodModalOpen(false);
          }}
          panelClassName="contents"
        >
          <div className="w-full max-w-md max-h-[calc(100dvh-2rem)] overflow-y-auto rounded-2xl border border-gray-200 bg-white shadow-2xl animate-in fade-in zoom-in-95">
            <div className="flex items-center justify-between p-5 border-b border-gray-100 bg-gray-50/50">
              <div className="flex items-center gap-2">
                <FileCheck className="w-5 h-5 text-emerald-600" />
                <h2 className="font-bold text-gray-900 text-base">تسجيل التسليم</h2>
              </div>
              <button
                type="button"
                aria-label="إغلاق"
                onClick={() => setIsPodModalOpen(false)}
                className="rounded-lg p-2 text-gray-400 hover:bg-gray-100 hover:text-gray-600"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 space-y-4">
              <div className="bg-emerald-50 border border-emerald-100 rounded-xl p-3 text-xs text-emerald-900 space-y-1">
                <div><span className="font-bold">أمر التوصيل:</span> {selectedDelivery.delivery_number}</div>
                <div><span className="font-bold">العميل:</span> {selectedDelivery.customer_name}</div>
                <div><span className="font-bold">الموقع:</span> {selectedDelivery.destination_address}</div>
              </div>

              <div>
                <label htmlFor="delivery-recipient" className="block text-xs font-semibold text-gray-700 mb-1">اسم المستلم ووظيفته بالموقع *</label>
                <input
                  id="delivery-recipient"
                  type="text"
                  required
                  value={podRecipient}
                  onChange={(event) => setPodRecipient(event.target.value)}
                  placeholder="مثال: م/ حسام أحمد - مهندس تنفيذ الموقع"
                  className="w-full border border-gray-300 rounded-lg p-2.5 text-sm focus:outline-hidden focus:border-primary"
                />
              </div>

              <div>
                <label htmlFor="delivery-notes" className="block text-xs font-semibold text-gray-700 mb-1">ملاحظات التسليم (وليست توقيعاً)</label>
                <textarea
                  id="delivery-notes"
                  rows={3}
                  placeholder="مثال: تم التعتيق والفرز بالكامل واستلام أذونات الوزن المرفقة سليمة دون عجز..."
                  value={podNotes}
                  onChange={(event) => setPodNotes(event.target.value)}
                  className="w-full border border-gray-300 rounded-lg p-2.5 text-sm focus:outline-hidden focus:border-primary"
                />
              </div>

              {deliveryError && <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-bold text-rose-800">{deliveryError}</p>}

              <div className="flex items-center justify-end gap-3 pt-3 border-t border-gray-100">
                <Button type="button" variant="outline" onClick={() => setIsPodModalOpen(false)}>إلغاء</Button>
                <Button onClick={handleConfirmPod} disabled={actionLoading} className="bg-emerald-600 hover:bg-emerald-700 text-white">
                  {actionLoading ? "جارٍ التسجيل..." : "اعتماد التسليم"}
                </Button>
              </div>
            </div>
          </div>
        </PanelDialog>
      )}
    </AppShell>
  );
}
