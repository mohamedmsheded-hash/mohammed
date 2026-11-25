"use client";

import React, { useEffect, useState } from "react";
import {
  Settings,
  ShieldCheck,
  Database,
  Download,
  Save,
  CreditCard,
  PlusCircle,
  Building2,
  X,
} from "lucide-react";
import { AppShell } from "@/components/layout/app-shell";
import { Button } from "@/components/ui/button";
import { createClient } from "@/lib/supabase/client";
import { savePaymentMethodAction } from "@/server/actions/finance";
import { updateOrganizationSettingsAction, exportFullBackupAction } from "@/server/actions/settings";

export default function SettingsPage() {
  const [activeTab, setActiveTab] = useState<"PAYMENTS" | "POLICIES" | "BACKUP">("PAYMENTS");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const [orgName, setOrgName] = useState("شركه شديد لتجارة مواد البناء");
  const [taxNumber, setTaxNumber] = useState("");
  const [commercialReg, setCommercialReg] = useState("");
  const [allowNegativeStock, setAllowNegativeStock] = useState(false);
  const [settings, setSettings] = useState({
    hotline: "01012345678",
    whatsapp: "201012345678",
    address: "المنطقة الصناعية - طريق الواحات",
    shift_mode: "FLEXIBLE" as "FLEXIBLE" | "REQUIRED",
    allow_direct_dropship: true,
    prevent_sell_below_cost: true,
    default_print_mode: "A4" as "A4" | "A5" | "THERMAL",
    whatsapp_api_mode: "WA_LINK" as "WA_LINK" | "CLOUD_API",
    whatsapp_api_url: "",
    whatsapp_api_token: "",
    auto_backup_reminder_days: 7,
  });

  const [paymentMethods, setPaymentMethods] = useState<any[]>([]);
  const [cashboxes, setCashboxes] = useState<any[]>([]);
  const [showMethodModal, setShowMethodModal] = useState(false);
  const [editingMethodId, setEditingMethodId] = useState<string | null>(null);
  const [methodForm, setMethodForm] = useState({
    code: "",
    name_ar: "",
    method_type: "CUSTOM" as "CASH" | "BANK_TRANSFER" | "INSTAPAY" | "WALLET" | "CHEQUE" | "CREDIT" | "CUSTOM",
    cashbox_id: "",
    requires_proof_image: false,
    requires_verification: false,
    account_details: "",
    is_active: true,
    sort_order: 10,
  });

  const loadAll = async () => {
    setLoading(true);
    const supabase = createClient();
    const [{ data: org }, { data: methods }, { data: boxes }] = await Promise.all([
      supabase.from("organizations").select("*").single(),
      supabase.from("payment_methods").select("*, cashbox:cashboxes(name_ar)").order("sort_order"),
      supabase.from("cashboxes").select("id,name_ar,type").eq("is_active", true),
    ]);

    if (org) {
      setOrgName(org.name_ar);
      setTaxNumber(org.tax_number || "");
      setCommercialReg(org.commercial_reg || "");
      setAllowNegativeStock(Boolean(org.allow_negative_stock));
      if (org.settings) {
        setSettings((prev) => ({ ...prev, ...org.settings }));
      }
    }
    setPaymentMethods(methods || []);
    setCashboxes(boxes || []);
    if (boxes?.[0]) setMethodForm((prev) => ({ ...prev, cashbox_id: prev.cashbox_id || boxes[0].id }));
    setLoading(false);
  };

  useEffect(() => {
    void loadAll();
  }, []);

  const handleSaveOrgSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await updateOrganizationSettingsAction({
        name_ar: orgName,
        tax_number: taxNumber || null,
        commercial_reg: commercialReg || null,
        allow_negative_stock: allowNegativeStock,
        settings,
      });
      alert("تم حفظ إعدادات الشركة والسياسات بنجاح!");
    } catch (err: any) {
      alert(err.message);
    } finally {
      setSaving(false);
    }
  };

  const handleSavePaymentMethod = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await savePaymentMethodAction({
        id: editingMethodId || undefined,
        code: methodForm.code || `PM-${Date.now().toString().slice(-4)}`,
        name_ar: methodForm.name_ar,
        method_type: methodForm.method_type,
        cashbox_id: methodForm.cashbox_id || null,
        requires_proof_image: methodForm.requires_proof_image,
        requires_verification: methodForm.requires_verification,
        account_details: methodForm.account_details || null,
        is_active: methodForm.is_active,
        sort_order: methodForm.sort_order,
      });
      setShowMethodModal(false);
      setEditingMethodId(null);
      await loadAll();
    } catch (err: any) {
      alert(err.message);
    } finally {
      setSaving(false);
    }
  };

  const handleDownloadFullBackup = async () => {
    setSaving(true);
    try {
      const data = await exportFullBackupAction();
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `shadeed_erp_backup_${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch (err: any) {
      alert(err.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <AppShell title="الإعدادات وطرق الدفع والسياسات" breadcrumb="الإعدادات">
      <div className="space-y-6">
        <div>
          <h1 className="text-xl md:text-2xl font-extrabold flex items-center gap-2">
            <Settings className="w-6 h-6 text-brand" />
            <span>إعدادات المنظومة وطرق الدفع والنسخ الاحتياطي</span>
          </h1>
          <p className="text-xs text-muted mt-1">
            إضافة وتعديل طرق الدفع المخصصة (كاش، صور تحويلات، حسابات بنكية)، وضبط سياسات المخزون والورديات
          </p>
        </div>

        {/* Tabs */}
        <div className="flex flex-wrap gap-2 bg-surface p-1.5 rounded-xl border w-fit">
          <button
            onClick={() => setActiveTab("PAYMENTS")}
            className={`px-4 py-2 rounded-lg text-xs font-extrabold flex items-center gap-2 ${
              activeTab === "PAYMENTS" ? "bg-brand text-white" : "text-muted"
            }`}
          >
            <CreditCard className="w-4 h-4" />
            <span>طرق الدفع والحسابات البنكية</span>
          </button>
          <button
            onClick={() => setActiveTab("POLICIES")}
            className={`px-4 py-2 rounded-lg text-xs font-extrabold flex items-center gap-2 ${
              activeTab === "POLICIES" ? "bg-nav text-white" : "text-muted"
            }`}
          >
            <ShieldCheck className="w-4 h-4" />
            <span>بيانات الشركة والسياسات</span>
          </button>
          <button
            onClick={() => setActiveTab("BACKUP")}
            className={`px-4 py-2 rounded-lg text-xs font-extrabold flex items-center gap-2 ${
              activeTab === "BACKUP" ? "bg-nav text-white" : "text-muted"
            }`}
          >
            <Database className="w-4 h-4" />
            <span>النسخ الاحتياطي الكامل</span>
          </button>
        </div>

        {/* Tab 1: Dynamic Payment Methods (Req #9) */}
        {activeTab === "PAYMENTS" && (
          <div className="bg-surface border border-border rounded-card p-5 space-y-4">
            <div className="flex items-center justify-between flex-wrap gap-3 border-b pb-3">
              <div>
                <h2 className="text-sm font-extrabold">طرق الدفع المفعلة في الفواتير وسندات القبض</h2>
                <p className="text-xs text-muted">تقدر تضيف أي طريقة دفع جديدة، وتربطها بالخزينة أو البنك، وتحدد هل تتطلب صورة ومراجعة أم لا</p>
              </div>
              <Button
                onClick={() => {
                  setEditingMethodId(null);
                  setMethodForm({
                    code: `PM-${paymentMethods.length + 1}`,
                    name_ar: "",
                    method_type: "CUSTOM",
                    cashbox_id: cashboxes[0]?.id || "",
                    requires_proof_image: true,
                    requires_verification: true,
                    account_details: "",
                    is_active: true,
                    sort_order: 10,
                  });
                  setShowMethodModal(true);
                }}
              >
                <PlusCircle className="w-4 h-4" />
                <span>إضافة طريقة دفع جديدة</span>
              </Button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
              {loading ? (
                <p className="text-muted">جاري التحميل...</p>
              ) : paymentMethods.map((m) => (
                <div key={m.id} className="p-4 rounded-xl border bg-gray-50/70 flex items-start justify-between gap-3">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <strong className="text-sm">{m.name_ar}</strong>
                      <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${m.is_active ? "bg-emerald-100 text-emerald-700" : "bg-gray-200 text-gray-600"}`}>
                        {m.is_active ? "مفعّل" : "موقوف"}
                      </span>
                    </div>
                    <p className="text-muted">الحساب المرتبط: {m.cashbox?.name_ar || "غير محدد"}</p>
                    <p className="text-muted">{m.account_details}</p>
                    <div className="flex gap-2 pt-1 text-[10px] font-bold">
                      {m.requires_proof_image && <span className="bg-blue-50 text-blue-700 px-2 py-0.5 rounded">📷 يتطلب صورة إيصال</span>}
                      {m.requires_verification && <span className="bg-amber-50 text-amber-800 px-2 py-0.5 rounded">⏳ يمر على مراجعة المحاسب</span>}
                    </div>
                  </div>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      setEditingMethodId(m.id);
                      setMethodForm({
                        code: m.code,
                        name_ar: m.name_ar,
                        method_type: m.method_type,
                        cashbox_id: m.cashbox_id || "",
                        requires_proof_image: Boolean(m.requires_proof_image),
                        requires_verification: Boolean(m.requires_verification),
                        account_details: m.account_details || "",
                        is_active: Boolean(m.is_active),
                        sort_order: m.sort_order || 10,
                      });
                      setShowMethodModal(true);
                    }}
                  >
                    تعديل
                  </Button>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Tab 2: Company Branding & System Policies */}
        {activeTab === "POLICIES" && (
          <form onSubmit={handleSaveOrgSettings} className="bg-surface border border-border rounded-card p-6 space-y-6 text-xs">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block font-bold mb-1">اسم الشركة الرسمي (يظهر على الفواتير والـ PDF)</label>
                <input required value={orgName} onChange={(e) => setOrgName(e.target.value)} className="w-full h-10 px-3 border rounded-lg font-bold" />
              </div>
              <div>
                <label className="block font-bold mb-1">رقم التليفون / الخط الساخن</label>
                <input value={settings.hotline} onChange={(e) => setSettings({ ...settings, hotline: e.target.value })} className="w-full h-10 px-3 border rounded-lg font-bold" />
              </div>
              <div>
                <label className="block font-bold mb-1">العنوان الرسمي</label>
                <input value={settings.address} onChange={(e) => setSettings({ ...settings, address: e.target.value })} className="w-full h-10 px-3 border rounded-lg" />
              </div>
              <div>
                <label className="block font-bold mb-1">رقم الواتساب للإرسال السريع (بالمفتاح الدولي مثلاً 2010...)</label>
                <input value={settings.whatsapp} onChange={(e) => setSettings({ ...settings, whatsapp: e.target.value })} className="w-full h-10 px-3 border rounded-lg" />
              </div>
              <div>
                <label className="block font-bold mb-1">السجل التجاري</label>
                <input value={commercialReg} onChange={(e) => setCommercialReg(e.target.value)} className="w-full h-9 px-3 border rounded-lg" />
              </div>
              <div>
                <label className="block font-bold mb-1">البطاقة الضريبية</label>
                <input value={taxNumber} onChange={(e) => setTaxNumber(e.target.value)} className="w-full h-9 px-3 border rounded-lg" />
              </div>
            </div>

            <div className="border-t pt-4 space-y-3">
              <h3 className="text-sm font-extrabold">سياسات المخزون والخزينة والطباعة</h3>
              <label className="flex items-center gap-2 font-bold cursor-pointer">
                <input type="checkbox" checked={allowNegativeStock} onChange={(e) => setAllowNegativeStock(e.target.checked)} />
                <span>السماح بالبيع بالسالب عند عجز المخزون المؤقت (بدل المنع الكامل)</span>
              </label>
              <label className="flex items-center gap-2 font-bold cursor-pointer">
                <input type="checkbox" checked={settings.allow_direct_dropship} onChange={(e) => setSettings({ ...settings, allow_direct_dropship: e.target.checked })} />
                <span>تفعيل خيار الشحن المباشر من المصنع لموقع العميل بدون خصم المخزن</span>
              </label>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2">
                <div>
                  <label className="block font-bold mb-1">نظام الورديات والخزينة</label>
                  <select value={settings.shift_mode} onChange={(e) => setSettings({ ...settings, shift_mode: e.target.value as any })} className="w-full h-9 px-3 border rounded-lg font-bold">
                    <option value="FLEXIBLE">خزينة مستمرة مرنة + إغلاق وردية اختياري</option>
                    <option value="REQUIRED">ورديات إلزامية لكل كاشير مع جرد يومي</option>
                  </select>
                </div>
                <div>
                  <label className="block font-bold mb-1">وضع إرسال رسائل واتساب</label>
                  <select value={settings.whatsapp_api_mode} onChange={(e) => setSettings({ ...settings, whatsapp_api_mode: e.target.value as any })} className="w-full h-9 px-3 border rounded-lg font-bold">
                    <option value="WA_LINK">رابط واتساب مباشر مجاني (wa.me)</option>
                    <option value="CLOUD_API">إرسال تلقائي عبر API (يتطلب Webhook و Token)</option>
                  </select>
                </div>
              </div>
            </div>

            <div className="flex justify-end">
              <Button type="submit" disabled={saving}>
                <Save className="w-4 h-4" />
                <span>{saving ? "جاري الحفظ..." : "حفظ الإعدادات"}</span>
              </Button>
            </div>
          </form>
        )}

        {/* Tab 3: Backup */}
        {activeTab === "BACKUP" && (
          <div className="bg-surface border border-border rounded-card p-6 space-y-4 text-xs">
            <h3 className="text-base font-extrabold flex items-center gap-2">
              <Database className="w-5 h-5 text-brand" />
              <span>تحميل نسخة احتياطية كاملة لقاعدة البيانات (JSON)</span>
            </h3>
            <p className="text-muted leading-relaxed">
              تحتفظ هذه النسخة بجميع الأصناف، العملاء الرئيسيين والفرعيين، الموردين، الفواتير، الحجوزات، الإيصالات، الخزائن، وحركات المخزون الحالية في ملف واحد تقدر تحفظه على جهازك أو فلاشة في أي وقت.
            </p>
            <Button onClick={handleDownloadFullBackup} disabled={saving}>
              <Download className="w-4 h-4" />
              <span>{saving ? "جاري التصدير..." : "تحميل النسخة الاحتياطية الآن"}</span>
            </Button>
          </div>
        )}
      </div>

      {/* Add/Edit Payment Method Modal */}
      {showMethodModal && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <form onSubmit={handleSavePaymentMethod} className="bg-white rounded-2xl p-6 max-w-md w-full space-y-3 text-xs shadow-2xl">
            <div className="flex justify-between items-center border-b pb-2">
              <h3 className="font-extrabold text-base">{editingMethodId ? "تعديل طريقة الدفع" : "إضافة طريقة دفع جديدة"}</h3>
              <button type="button" onClick={() => setShowMethodModal(false)}><X className="w-5 h-5" /></button>
            </div>
            <div>
              <label className="block font-bold mb-1">اسم طريقة الدفع بالعربية *</label>
              <input required placeholder="مثال: تحويل بنكي CIB / محفظة الشركة" value={methodForm.name_ar} onChange={(e) => setMethodForm({ ...methodForm, name_ar: e.target.value })} className="w-full h-9 px-3 border rounded-lg font-bold" />
            </div>
            <div>
              <label className="block font-bold mb-1">النوع</label>
              <select value={methodForm.method_type} onChange={(e) => setMethodForm({ ...methodForm, method_type: e.target.value as any })} className="w-full h-9 px-3 border rounded-lg font-bold">
                <option value="CASH">نقدي (كاش)</option>
                <option value="INSTAPAY">إنستاباي (InstaPay)</option>
                <option value="BANK_TRANSFER">حساب / تحويل بنكي</option>
                <option value="WALLET">محفظة إلكترونية</option>
                <option value="CHEQUE">شيك بنكي</option>
                <option value="CUSTOM">طريقة دفع مخصصة</option>
              </select>
            </div>
            <div>
              <label className="block font-bold mb-1">الخزينة / الحساب البنكي اللي تدخل فيه الفلوس</label>
              <select value={methodForm.cashbox_id} onChange={(e) => setMethodForm({ ...methodForm, cashbox_id: e.target.value })} className="w-full h-9 px-3 border rounded-lg font-bold">
                {cashboxes.map((c) => <option key={c.id} value={c.id}>{c.name_ar}</option>)}
              </select>
            </div>
            <div>
              <label className="block font-bold mb-1">تعليمات أو رقم الحساب للظهور للموظف</label>
              <input value={methodForm.account_details} onChange={(e) => setMethodForm({ ...methodForm, account_details: e.target.value })} className="w-full h-9 px-3 border rounded-lg" />
            </div>
            <label className="flex items-center gap-2 font-bold cursor-pointer">
              <input type="checkbox" checked={methodForm.requires_proof_image} onChange={(e) => setMethodForm({ ...methodForm, requires_proof_image: e.target.checked })} />
              <span>طلب إرفاق صورة التحويل / الإيصال</span>
            </label>
            <label className="flex items-center gap-2 font-bold cursor-pointer">
              <input type="checkbox" checked={methodForm.requires_verification} onChange={(e) => setMethodForm({ ...methodForm, requires_verification: e.target.checked })} />
              <span>تحتاج مراجعة واعتماد المحاسب قبل نزول الرصيد في الخزينة</span>
            </label>
            <label className="flex items-center gap-2 font-bold cursor-pointer">
              <input type="checkbox" checked={methodForm.is_active} onChange={(e) => setMethodForm({ ...methodForm, is_active: e.target.checked })} />
              <span>تفعيل الطريقة حالياً</span>
            </label>
            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="outline" onClick={() => setShowMethodModal(false)}>إلغاء</Button>
              <Button type="submit" disabled={saving}>حفظ طريقة الدفع</Button>
            </div>
          </form>
        </div>
      )}
    </AppShell>
  );
}
