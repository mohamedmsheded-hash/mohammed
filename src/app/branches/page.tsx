"use client";

import React, { useState } from "react";
import { Building2, Check, Edit3, GitBranch, MapPin, Phone, Plus, Save, ToggleLeft } from "lucide-react";
import { AppShell } from "@/components/layout/app-shell";
import { Button } from "@/components/ui/button";
import { createClient } from "@/lib/supabase/client";
import { useInstantQuery } from "@/lib/cache/use-instant-query";
import { useShell } from "@/components/layout/shell-context";
import { saveBranchAction } from "@/server/actions/settings";
import { ARABIC_PLURALS, formatArabicCount } from "@/lib/arabic";

type Branch = {
  id: string;
  code: string;
  name_ar: string;
  address: string | null;
  phone: string | null;
  is_active: boolean;
};

type BranchForm = Omit<Branch, "id"> & { id?: string };

const emptyForm: BranchForm = {
  code: "",
  name_ar: "",
  address: "",
  phone: "",
  is_active: true,
};

export default function BranchesPage() {
  const { switchBranch, refreshShell, activeBranchId } = useShell();
  const [form, setForm] = useState<BranchForm>(emptyForm);
  const [saving, setSaving] = useState(false);

  const { data, loading, refresh, mutate } = useInstantQuery<{
    branches: Branch[];
    currentBranchId: string;
  }>({
    key: "page:branches",
    tables: ["branches", "profiles"],
    initialData: { branches: [], currentBranchId: "" },
    fetcher: async () => {
      const supabase = createClient();
      const {
        data: { user },
      } = await supabase.auth.getUser();
      const [{ data: branchRows }, { data: profile }] = await Promise.all([
        supabase.from("branches").select("id,code,name_ar,address,phone,is_active").order("name_ar"),
        user
          ? supabase.from("profiles").select("branch_id").eq("id", user.id).maybeSingle()
          : Promise.resolve({ data: null }),
      ]);
      const rows = branchRows || [];
      return {
        branches: rows,
        currentBranchId: profile?.branch_id || rows.find((b) => b.is_active)?.id || "",
      };
    },
  });

  const branches = data.branches;
  const currentBranchId = activeBranchId || data.currentBranchId;

  const handleSave = async (event: React.FormEvent) => {
    event.preventDefault();
    const submitted = { ...form };
    const optimisticId = submitted.id || `temp-${Date.now()}`;

    // Optimistic update: reflect immediately in UI
    mutate((prev) => {
      const nextBranch: Branch = {
        id: optimisticId,
        code: submitted.code || "جديد",
        name_ar: submitted.name_ar,
        address: submitted.address || null,
        phone: submitted.phone || null,
        is_active: submitted.is_active,
      };
      const exists = prev.branches.some((b) => b.id === optimisticId);
      return {
        ...prev,
        branches: exists
          ? prev.branches.map((b) => (b.id === optimisticId ? nextBranch : b))
          : [...prev.branches, nextBranch],
      };
    });
    setForm(emptyForm);
    setSaving(true);

    try {
      await saveBranchAction({
        ...submitted,
        code: submitted.id ? submitted.code : undefined,
        address: submitted.address || null,
        phone: submitted.phone || null,
      });
      void refresh(true);
      void refreshShell();
      alert("تم حفظ بيانات الفرع بنجاح");
    } catch (error) {
      void refresh(true);
      alert(error instanceof Error ? error.message : "تعذر حفظ الفرع");
    } finally {
      setSaving(false);
    }
  };

  const handleSwitch = async (branchId: string) => {
    if (branchId === currentBranchId) return;
    mutate((prev) => ({ ...prev, currentBranchId: branchId }));
    await switchBranch(branchId);
  };

  return (
    <AppShell title="الفروع والتنقل" breadcrumb="إدارة النظام">
      <div className="space-y-6">
        <div>
          <div className="flex items-center gap-2">
            <GitBranch className="w-6 h-6 text-brand" />
            <h1 className="text-xl md:text-2xl font-extrabold">إدارة الفروع والتنقل السريع</h1>
          </div>
          <p className="text-xs text-muted mt-1">أضف الفروع وعدّل بياناتها أو بدّل الفرع الحالي من مكان واحد.</p>
        </div>

        <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_360px] gap-5 items-start">
          <section className="bg-surface border border-border rounded-card p-5 space-y-4">
            <div className="flex items-center justify-between gap-3 border-b border-border pb-3">
              <div>
                <h2 className="text-sm font-extrabold">الفروع المسجلة</h2>
                <p className="text-xs text-muted mt-1">الفرع الحالي يظهر في شريط العنوان ويُحفظ على حسابك.</p>
              </div>
              <span className="text-xs font-bold text-brand bg-brand-soft px-2.5 py-1 rounded-full">{formatArabicCount(branches.length, ARABIC_PLURALS.branchShort)}</span>
            </div>

            {loading ? (
              <p className="text-sm text-muted py-8 text-center">جاري تحميل الفروع...</p>
            ) : branches.length === 0 ? (
              <p className="text-sm text-muted py-8 text-center">لا توجد فروع بعد.</p>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {branches.map((branch) => {
                  const isCurrent = branch.id === currentBranchId;
                  return (
                    <article key={branch.id} className={`border rounded-xl p-4 space-y-3 ${isCurrent ? "border-brand bg-brand-soft/40" : "border-border bg-white"}`}>
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex items-start gap-2 min-w-0">
                          <div className={`w-9 h-9 shrink-0 rounded-lg grid place-items-center ${isCurrent ? "bg-brand text-white" : "bg-slate-100 text-muted"}`}>
                            <Building2 className="w-4 h-4" />
                          </div>
                          <div className="min-w-0">
                            <h3 className="font-extrabold text-sm truncate">{branch.name_ar}</h3>
                            <p className="text-[10px] text-muted">كود الفرع: {branch.code}</p>
                          </div>
                        </div>
                        <span className={`text-[10px] px-2 py-1 rounded-full font-bold whitespace-nowrap ${branch.is_active ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-500"}`}>
                          {branch.is_active ? "مفعّل" : "متوقف"}
                        </span>
                      </div>
                      <div className="space-y-1 text-[11px] text-muted min-h-10">
                        {branch.address && <p className="flex items-center gap-1.5"><MapPin className="w-3.5 h-3.5" />{branch.address}</p>}
                        {branch.phone && <p className="flex items-center gap-1.5"><Phone className="w-3.5 h-3.5" />{branch.phone}</p>}
                      </div>
                      <div className="flex items-center gap-2 pt-2 border-t border-border">
                        <Button size="sm" variant={isCurrent ? "soft" : "default"} disabled={!branch.is_active || isCurrent} onClick={() => void handleSwitch(branch.id)}>
                          {isCurrent ? <Check className="w-3.5 h-3.5" /> : <GitBranch className="w-3.5 h-3.5" />}
                          <span>{isCurrent ? "الفرع الحالي" : "الانتقال إليه"}</span>
                        </Button>
                        <Button size="sm" variant="outline" onClick={() => setForm(branch)}>
                          <Edit3 className="w-3.5 h-3.5" />
                          <span>تعديل</span>
                        </Button>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </section>

          <form onSubmit={handleSave} className="bg-surface border border-border rounded-card p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-border pb-3">
              <div>
                <h2 className="text-sm font-extrabold">{form.id ? "تعديل فرع" : "إضافة فرع"}</h2>
                <p className="text-xs text-muted mt-1">إيقاف الفرع مش بيمسح العمليات القديمة.</p>
              </div>
              <button type="button" className="text-xs font-bold text-muted hover:text-brand" onClick={() => setForm(emptyForm)}>جديد</button>
            </div>
            <label className="block text-xs font-bold">اسم الفرع<input required value={form.name_ar} onChange={(event) => setForm({ ...form, name_ar: event.target.value })} className="mt-1 w-full h-10 px-3 border border-border rounded-lg outline-none focus:border-brand" /></label>
            <label className="block text-xs font-bold">العنوان<input value={form.address || ""} onChange={(event) => setForm({ ...form, address: event.target.value })} className="mt-1 w-full h-10 px-3 border border-border rounded-lg outline-none focus:border-brand" /></label>
            <label className="block text-xs font-bold">الهاتف<input value={form.phone || ""} onChange={(event) => setForm({ ...form, phone: event.target.value })} className="mt-1 w-full h-10 px-3 border border-border rounded-lg outline-none focus:border-brand" /></label>
            <label className="flex items-center gap-2 text-xs font-bold cursor-pointer"><input type="checkbox" checked={form.is_active} onChange={(event) => setForm({ ...form, is_active: event.target.checked })} /><ToggleLeft className="w-4 h-4 text-brand" /> الفرع شغال ومتاح للاستخدام</label>
            <Button type="submit" disabled={saving} className="w-full"><Save className="w-4 h-4" /><span>{saving ? "جاري الحفظ..." : "حفظ بيانات الفرع"}</span></Button>
            <p className="text-[10px] leading-relaxed text-muted">مدير النظام بس يقدر يدير الفروع، وكل تغيير بيتسجل في سجل الحركات.</p>
          </form>
        </div>
      </div>
    </AppShell>
  );
}
