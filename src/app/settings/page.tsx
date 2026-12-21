"use client";

import React, { useEffect, useRef, useState } from "react";
import {
  Settings,
  ShieldCheck,
  Database,
  Download,
  FileUp,
  Save,
  CreditCard,
  PlusCircle,
  Building2,
  X,
  Image as ImageIcon,
} from "lucide-react";
import { AppShell } from "@/components/layout/app-shell";
import { Button } from "@/components/ui/button";
import { createClient } from "@/lib/supabase/client";
import { savePaymentMethodAction } from "@/server/actions/finance";
import {
  updateOrganizationSettingsAction,
  exportFullBackupAction,
  recordBackupRestoreAction,
  restoreBackupRowsAction,
  validateBackupRestoreAction,
  recomputeStockBalancesAction,
} from "@/server/actions/settings";
import { buildRestorePlan } from "@/server/services/backup-restore";

export default function SettingsPage() {
  const [activeTab, setActiveTab] = useState<"PAYMENTS" | "POLICIES" | "BACKUP" | "RECOMPUTE">("PAYMENTS");
  const [isAdmin, setIsAdmin] = useState(false);
  const [recomputing, setRecomputing] = useState(false);
  const [recomputeRuns, setRecomputeRuns] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [backupFile, setBackupFile] = useState<File | null>(null);
  const [restoreProgress, setRestoreProgress] = useState("");
  const restoreFileInput = useRef<HTMLInputElement>(null);

  const [orgName, setOrgName] = useState("شركة شديد لتجارة مواد البناء");
  const [taxNumber, setTaxNumber] = useState("");
  const [commercialReg, setCommercialReg] = useState("");
  const [allowNegativeStock, setAllowNegativeStock] = useState(false);
  const [settings, setSettings] = useState({
    system_admin_name: "محمد مصطفى",
    hotline: "01012345678",
    whatsapp: "201012345678",
    address: "المنطقة الصناعية - طريق الواحات",
    vat_rate: 14,
    vat_effective_from: new Date().toISOString().slice(0, 10),
    allow_direct_dropship: true,
    prevent_sell_below_cost: true,
    default_print_mode: "A4" as "A4" | "A5" | "THERMAL",
    whatsapp_api_mode: "WA_LINK" as "WA_LINK" | "CLOUD_API",
    whatsapp_api_url: "",
    whatsapp_api_token: "",
    auto_backup_reminder_days: 7,
    branding: {
      site_name: "شركة شديد لتجارة مواد البناء",
      logo_data_url: "",
    },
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
    const [{ data: org }, { data: methods }, { data: boxes }, { data: authUser }] = await Promise.all([
      supabase.from("organizations").select("*").single(),
      supabase.from("payment_methods").select("*, cashbox:cashboxes(name_ar)").order("sort_order"),
      supabase.from("cashboxes").select("id,name_ar,type").eq("is_active", true),
      supabase.auth.getUser(),
    ]);
    if (authUser?.user) {
      const { data: profile } = await supabase
        .from("profiles")
        .select("role_code")
        .eq("id", authUser.user.id)
        .eq("is_active", true)
        .maybeSingle();
      setIsAdmin(profile?.role_code === "ADMIN");
    }

    if (org) {
      setOrgName(org.name_ar);
      setTaxNumber(org.tax_number || "");
      setCommercialReg(org.commercial_reg || "");
      setAllowNegativeStock(Boolean(org.allow_negative_stock));
      if (org.settings) {
        const savedRates = Array.isArray(org.settings.vat_rates) ? [...org.settings.vat_rates] : [];
        const latestRate = savedRates.sort((left: any, right: any) =>
          String(left.effective_from).localeCompare(String(right.effective_from))
        ).at(-1);
        setSettings((prev) => ({
          ...prev,
          ...org.settings,
          vat_rate: Number(latestRate?.rate ?? org.settings.vat_rate ?? prev.vat_rate),
          vat_effective_from: latestRate?.effective_from || org.settings.vat_effective_from || prev.vat_effective_from,
        }));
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

  const [settingsFeedback, setSettingsFeedback] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  const handleSaveOrgSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSettingsFeedback(null);
    const vatRateNum = Number(settings.vat_rate);
    if (!Number.isFinite(vatRateNum) || vatRateNum < 0 || vatRateNum > 100) {
      setSettingsFeedback({ type: "err", text: "معدل ضريبة القيمة المضافة يجب أن يكون بين 0% و 100%." });
      return;
    }
    setSaving(true);
    try {
      const res = await updateOrganizationSettingsAction({
        name_ar: orgName,
        tax_number: taxNumber || null,
        commercial_reg: commercialReg || null,
        allow_negative_stock: allowNegativeStock,
        settings,
      });
      if (res && !res.success) {
        setSettingsFeedback({ type: "err", text: res.message });
        alert(res.message);
        return;
      }
      window.dispatchEvent(new CustomEvent("system-admin-name-updated", { detail: settings.system_admin_name.trim() }));
      const okMsg = "تم حفظ إعدادات الشركة والسياسات بنجاح!";
      setSettingsFeedback({ type: "ok", text: okMsg });
      alert(okMsg);
    } catch (err: any) {
      const errMsg = err?.message || "تعذر حفظ إعدادات الشركة.";
      setSettingsFeedback({ type: "err", text: errMsg });
      alert(errMsg);
    } finally {
      setSaving(false);
    }
  };

  const handleLogoChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    if (file.size > 1_000_000) {
      alert("حجم الصورة يجب ألا يتجاوز 1 ميجابايت");
      event.target.value = "";
      return;
    }
    const reader = new FileReader();
    reader.onload = () => setSettings((prev) => ({
      ...prev,
      branding: { ...prev.branding, logo_data_url: String(reader.result || "") },
    }));
    reader.readAsDataURL(file);
  };

  const handleRecomputeStockBalances = async () => {
    if (!isAdmin) return;
    setRecomputing(true);
    try {
      const result = await recomputeStockBalancesAction();
      setRecomputeRuns((runs) => [{
        run: runs.length + 1,
        ranAt: new Date().toLocaleString("ar-EG"),
        ...result,
      }, ...runs]);
      setSettingsFeedback({ type: "ok", text: "تمت إعادة احتساب أرصدة المخزون بنجاح." });
      alert("تمت إعادة احتساب أرصدة المخزون بنجاح.");
    } catch (err: any) {
      const msg = err?.message || "تعذر إعادة احتساب أرصدة المخزون.";
      setSettingsFeedback({ type: "err", text: msg });
      alert(msg);
    } finally {
      setRecomputing(false);
    }
  };

  const handleSavePaymentMethod = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await savePaymentMethodAction({
        id: editingMethodId || undefined,
        code: editingMethodId ? methodForm.code : undefined,
        name_ar: methodForm.name_ar,
        method_type: methodForm.method_type,
        cashbox_id: methodForm.cashbox_id || null,
        requires_proof_image: methodForm.requires_proof_image,
        requires_verification: methodForm.requires_verification,
        account_details: methodForm.account_details || null,
        is_active: methodForm.is_active,
        sort_order: methodForm.sort_order,
      });
      if (!res.success) {
        setSettingsFeedback({ type: "err", text: res.message });
        alert(res.message);
        return;
      }
      setShowMethodModal(false);
      setEditingMethodId(null);
      setSettingsFeedback({ type: "ok", text: "تم حفظ طريقة الدفع بنجاح." });
      alert("تم حفظ طريقة الدفع بنجاح.");
      await loadAll();
    } catch (err: any) {
      const msg = err?.message || "تعذر حفظ طريقة الدفع.";
      setSettingsFeedback({ type: "err", text: msg });
      alert(msg);
    } finally {
      setSaving(false);
    }
  };

  const handleDownloadFullBackup = async () => {
    setSaving(true);
    try {
      const result = await exportFullBackupAction();
      if (!result.success || !result.backup) {
        throw new Error("error" in result ? result.error : "تعذر إنشاء النسخة الاحتياطية");
      }
      const blob = new Blob([JSON.stringify(result.backup, null, 2)], { type: "application/json;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `shadeed_erp_backup_${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      setSettingsFeedback({ type: "ok", text: "تم تنزيل النسخة الاحتياطية بنجاح." });
      alert("تم تنزيل النسخة الاحتياطية بنجاح.");
    } catch (err: any) {
      const msg = err?.message || "تعذر تحميل النسخة الاحتياطية.";
      setSettingsFeedback({ type: "err", text: msg });
      alert(msg);
    } finally {
      setSaving(false);
    }
  };

  const handleRestoreBackup = async () => {
    if (!backupFile) return;
    if (backupFile.size > 20 * 1024 * 1024) {
      alert("حجم ملف النسخة يتجاوز الحد المسموح (20 ميجابايت)");
      return;
    }
    if (!confirm("سيتم إضافة السجلات غير الموجودة فقط. السجلات الحالية لن تُحذف أو تُعدّل. هل تريد المتابعة؟")) return;

    setSaving(true);
    setRestoreProgress("جاري فحص ملف النسخة...");
    let inserted = 0;
    let skipped = 0;
    try {
      const content = JSON.parse(await backupFile.text()) as unknown;
      const plan = buildRestorePlan(content);
      const access = await validateBackupRestoreAction(plan.organizationId);
      if (!access.success) throw new Error(access.error);

      for (const batch of plan.batches) {
        for (let offset = 0; offset < batch.rows.length; offset += 100) {
          const rows = batch.rows.slice(offset, offset + 100);
          setRestoreProgress(`جاري استعادة ${batch.table} (${Math.min(offset + rows.length, batch.rows.length)} من ${batch.rows.length})...`);
          const result = await restoreBackupRowsAction({
            organizationId: plan.organizationId,
            table: batch.table,
            rows,
          });
          if (!result.success) throw new Error(result.error);
          inserted += result.inserted;
          skipped += result.skipped;
        }
      }

      const audit = await recordBackupRestoreAction({ organizationId: plan.organizationId, inserted, skipped });
      if (!audit.success) throw new Error(audit.error);
      setBackupFile(null);
      if (restoreFileInput.current) restoreFileInput.current.value = "";
      alert(`اكتملت الاستعادة. أُضيف ${inserted} سجل، وتم تجاوز ${skipped} سجل موجود بالفعل.`);
      await loadAll();
    } catch (error) {
      const progressNote = inserted + skipped > 0
        ? `\nأُضيف حتى الآن ${inserted} سجل وتُرك ${skipped} سجل موجود. يمكنك إعادة المحاولة بأمان.`
        : "";
      alert(`${error instanceof Error ? error.message : "تعذرت استعادة النسخة"}${progressNote}`);
    } finally {
      setSaving(false);
      setRestoreProgress("");
    }
  };

  return (
    <AppShell title="الإعدادات وطرق الدفع" breadcrumb="الإعدادات">
      <div className="space-y-6">
        <div>
          <h1 className="text-xl md:text-2xl font-extrabold flex items-center gap-2">
            <Settings className="w-6 h-6 text-brand" />
            <span>إعدادات الشركة وطرق الدفع والنسخ الاحتياطي</span>
          </h1>
          <p className="text-xs text-muted mt-1">
            من هنا تقدر تضيف طرق دفع، وتظبط إعدادات المخزون، وتحمل نسخة احتياطية.
          </p>
        </div>

        {settingsFeedback && (
          <div
            role={settingsFeedback.type === "err" ? "alert" : "status"}
            aria-live="assertive"
            className={`rounded-lg border px-4 py-3 text-xs font-bold flex items-center justify-between gap-2 ${
              settingsFeedback.type === "ok"
                ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                : "border-rose-200 bg-rose-50 text-rose-800"
            }`}
          >
            <span>{settingsFeedback.text}</span>
            <button type="button" onClick={() => setSettingsFeedback(null)} aria-label="إغلاق الرسالة">
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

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
            <span>بيانات الشركة والإعدادات</span>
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
          {isAdmin && (
            <button
              onClick={() => setActiveTab("RECOMPUTE")}
              className={`px-4 py-2 rounded-lg text-xs font-extrabold flex items-center gap-2 ${
                activeTab === "RECOMPUTE" ? "bg-nav text-white" : "text-muted"
              }`}
            >
              <Database className="w-4 h-4" />
              <span>إعادة احتساب أرصدة المخزون</span>
            </button>
          )}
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
                    code: "",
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
          <form noValidate onSubmit={handleSaveOrgSettings} className="bg-surface border border-border rounded-card p-6 space-y-6 text-xs">
            {settingsFeedback && (
              <div
                role="alert"
                className={`rounded-lg border px-4 py-2.5 text-xs font-bold ${
                  settingsFeedback.type === "ok"
                    ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                    : "border-rose-200 bg-rose-50 text-rose-800"
                }`}
              >
                {settingsFeedback.text}
              </div>
            )}
            <div className="border-b border-border pb-5">
              <h2 className="text-sm font-extrabold flex items-center gap-2"><ImageIcon className="w-4 h-4 text-brand" /> شكل الموقع والشعار</h2>
              <div className="grid grid-cols-1 md:grid-cols-[minmax(0,1fr)_auto] gap-4 items-end mt-3">
                <div>
                  <label className="block font-bold mb-1">اسم الموقع اللي هيظهر في القائمة والفواتير</label>
                  <input required value={settings.branding.site_name} onChange={(e) => setSettings({ ...settings, branding: { ...settings.branding, site_name: e.target.value } })} className="w-full h-10 px-3 border rounded-lg font-bold" />
                </div>
                <div className="flex items-center gap-3">
                  <div className="w-12 h-12 rounded-xl overflow-hidden bg-brand-soft border border-[#ffe2ce] grid place-items-center text-brand font-extrabold">
                    {settings.branding.logo_data_url ? <img src={settings.branding.logo_data_url} alt="معاينة شعار الموقع" className="w-full h-full object-cover" /> : <ImageIcon className="w-5 h-5" />}
                  </div>
                  <label className="cursor-pointer text-xs font-bold text-brand hover:text-brand-dark">
                    تغيير الصورة
                    <input type="file" accept="image/png,image/jpeg,image/webp" onChange={handleLogoChange} className="sr-only" />
                  </label>
                </div>
              </div>
              <p className="text-[10px] text-muted mt-2">الشعار بيتحفظ مع إعدادات الشركة، والحد الأقصى لحجمه 1 ميجابايت.</p>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block font-bold mb-1">الاسم اللي هيظهر جنب الحساب فوق</label>
                <input required minLength={2} maxLength={100} value={settings.system_admin_name} onChange={(e) => setSettings({ ...settings, system_admin_name: e.target.value })} className="w-full h-10 px-3 border rounded-lg font-bold" />
              </div>
              <div>
                <label className="block font-bold mb-1">اسم الشركة اللي هيظهر على الفواتير وملفات PDF</label>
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
                <label className="block font-bold mb-1">رقم واتساب الشركة، واكتب كود الدولة قبله (مثال: 2010...)</label>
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
              <h3 className="text-sm font-extrabold">ضريبة القيمة المضافة</h3>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <label className="block font-bold">معدل الشركة (%)
                  <input
                    type="number"
                    step="0.01"
                    required
                    value={settings.vat_rate}
                    onChange={(event) => setSettings({ ...settings, vat_rate: Number(event.target.value) })}
                    className="mt-1 w-full h-9 px-3 border rounded-lg"
                  />
                </label>
                <label className="block font-bold">يسري ابتداءً من
                  <input
                    type="date"
                    required
                    value={settings.vat_effective_from}
                    onChange={(event) => setSettings({ ...settings, vat_effective_from: event.target.value })}
                    className="mt-1 w-full h-9 px-3 border rounded-lg"
                  />
                </label>
              </div>
            </div>

            <div className="border-t pt-4 space-y-3">
              <h3 className="text-sm font-extrabold">إعدادات المخزون والخزنة والطباعة</h3>
              <label className="flex items-center gap-2 font-bold cursor-pointer">
                <input type="checkbox" checked={allowNegativeStock} onChange={(e) => setAllowNegativeStock(e.target.checked)} />
                <span>السماح بالبيع حتى لو الكمية الموجودة في المخزن مش كفاية</span>
              </label>
              <label className="flex items-center gap-2 font-bold cursor-pointer">
                <input type="checkbox" checked={settings.allow_direct_dropship} onChange={(e) => setSettings({ ...settings, allow_direct_dropship: e.target.checked })} />
                <span>السماح بشحن الطلب من المصنع للعميل مباشرة من غير ما يتخصم من المخزن</span>
              </label>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2">
                <div>
                  <label className="block font-bold mb-1">طريقة إرسال رسائل واتساب</label>
                  <select value={settings.whatsapp_api_mode} onChange={(e) => setSettings({ ...settings, whatsapp_api_mode: e.target.value as any })} className="w-full h-9 px-3 border rounded-lg font-bold">
                    <option value="WA_LINK">رابط واتساب مباشر مجاني (wa.me)</option>
                    <option value="CLOUD_API">إرسال تلقائي (محتاج رابط الخدمة ورمز الوصول)</option>
                  </select>
                </div>
              </div>
            </div>

            <div className="flex justify-end">
              <Button
                type="submit"
                disabled={saving}
              >
                <Save className="w-4 h-4" />
                <span>{saving ? "جاري الحفظ..." : "حفظ الإعدادات"}</span>
              </Button>
            </div>
          </form>
        )}

        {/* Tab 3: Backup */}
        {activeTab === "BACKUP" && (
          <div className="bg-surface border border-border rounded-card p-4 sm:p-6 space-y-4 text-xs">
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
            <div className="border-t border-border pt-4 space-y-3">
              <h3 className="text-sm font-extrabold flex items-center gap-2">
                <FileUp className="h-4 w-4 text-brand" />
                <span>استعادة السجلات الناقصة</span>
              </h3>
              <p className="text-muted leading-relaxed">
                اختر ملف النسخة الاحتياطية بصيغة JSON. ستُضاف السجلات غير الموجودة فقط، ولن يتم حذف أو استبدال أي بيانات حالية. يمكن إعادة المحاولة بأمان إذا انقطع الاتصال.
              </p>
              <input
                ref={restoreFileInput}
                type="file"
                accept=".json,application/json"
                className="sr-only"
                onChange={(event) => setBackupFile(event.target.files?.[0] || null)}
                aria-label="اختيار ملف النسخة الاحتياطية"
              />
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                <Button type="button" variant="outline" onClick={() => restoreFileInput.current?.click()} disabled={saving}>
                  <FileUp className="h-4 w-4" />
                  <span>اختيار ملف النسخة</span>
                </Button>
                <span className="min-w-0 break-all text-muted" aria-live="polite">
                  {backupFile ? `${backupFile.name} (${(backupFile.size / 1024).toFixed(0)} كيلوبايت)` : "لم يتم اختيار ملف"}
                </span>
              </div>
              <Button type="button" onClick={handleRestoreBackup} disabled={saving || !backupFile}>
                <Database className="h-4 w-4" />
                <span>{saving ? restoreProgress || "جاري التنفيذ..." : "استعادة السجلات غير الموجودة"}</span>
              </Button>
            </div>
          </div>
        )}

        {/* Tab 4: Admin-only stock balance recompute */}
        {activeTab === "RECOMPUTE" && isAdmin && (
          <div className="bg-surface border border-border rounded-card p-4 sm:p-6 space-y-4 text-xs">
            <div className="flex items-center justify-between gap-3 flex-wrap border-b pb-4">
              <div>
                <h3 className="text-base font-extrabold flex items-center gap-2">
                  <Database className="w-5 h-5 text-brand" />
                  <span>إعادة احتساب أرصدة المخزون</span>
                </h3>
                <p className="text-muted mt-1">الإجراء متاح لمسؤول النظام فقط ولا يضيف أي صفوف للحركات.</p>
              </div>
              <Button type="button" onClick={handleRecomputeStockBalances} disabled={recomputing}>
                <Database className="w-4 h-4" />
                <span>{recomputing ? "جاري الاحتساب..." : "تشغيل إعادة الاحتساب"}</span>
              </Button>
            </div>

            {recomputeRuns.length === 0 ? (
              <p className="text-muted">لم يتم تشغيل إعادة الاحتساب بعد.</p>
            ) : (
              <div className="space-y-3">
                {recomputeRuns.map((run) => (
                  <section key={`${run.run}-${run.ranAt}`} className="border rounded-xl p-4 space-y-3" dir="rtl">
                    <div className="flex items-center justify-between gap-3 flex-wrap">
                      <strong>تشغيل رقم {run.run}</strong>
                      <span className="text-muted">{run.ranAt}</span>
                    </div>
                    <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
                      <div className="bg-gray-50 border rounded-lg p-3"><span className="block text-muted">عدد الحركات قبل</span><strong className="text-sm">{run.movement_count_before}</strong></div>
                      <div className="bg-gray-50 border rounded-lg p-3"><span className="block text-muted">عدد الحركات بعد</span><strong className="text-sm">{run.movement_count_after}</strong></div>
                      <div className="bg-gray-50 border rounded-lg p-3"><span className="block text-muted">صفوف أضيفت للحركات</span><strong className="text-sm">{run.movement_rows_appended}</strong></div>
                      <div className="bg-gray-50 border rounded-lg p-3"><span className="block text-muted">أرصدة تغيّر فيها</span><strong className="text-sm">{run.changed_scopes}</strong></div>
                    </div>
                    {Array.isArray(run.balance_changes) && run.balance_changes.length > 0 ? (
                      <div className="overflow-x-auto">
                        <table className="w-full border-collapse text-right">
                          <thead><tr className="border-b"><th className="p-2">المخزن</th><th className="p-2">الصنف</th><th className="p-2">القيمة القديمة</th><th className="p-2">القيمة الجديدة</th></tr></thead>
                          <tbody>
                            {run.balance_changes.map((change: any, index: number) => (
                              <tr key={`${change.warehouse_id}-${change.product_id}-${index}`} className="border-b">
                                <td className="p-2 font-mono">{change.warehouse_id}</td>
                                <td className="p-2 font-mono">{change.product_id}</td>
                                <td className="p-2">{Number(change.old_value).toFixed(3)}</td>
                                <td className="p-2">{Number(change.new_value).toFixed(3)}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    ) : (
                      <p className="text-emerald-700 font-bold">لا توجد أرصدة تغيّرت في هذا التشغيل.</p>
                    )}
                  </section>
                ))}
              </div>
            )}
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
