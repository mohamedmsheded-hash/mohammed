"use client";

import { FormEvent, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowLeft, Eye, EyeOff, Flame, LockKeyhole, Mail, ShieldCheck } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { Button } from "@/components/ui/button";
import { firstAccessiblePath } from "@/lib/auth/permissions";
import { invalidateInstantCache } from "@/lib/cache/instant-cache";
import { useShell } from "@/components/layout/shell-context";

export default function LoginPage() {
  const router = useRouter();
  const { refreshShell } = useShell();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (typeof window !== "undefined") {
      const sp = new URLSearchParams(window.location.search);
      if (sp.get("expired") === "1") {
        setError("انتهت صلاحية الجلسة أو تم تحديث النظام — يرجى تسجيل الدخول مجدداً.");
      }
    }
  }, []);

  const handleLogin = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setLoading(true);
    setError("");

    const supabase = createClient();
    const { data: loginData, error: loginError } = await supabase.auth.signInWithPassword({ email, password });

    if (loginError) {
      if (loginError.message?.toLowerCase().includes("email not confirmed")) {
        setError("يجب تأكيد البريد الإلكتروني لحساب الموظف قبل تسجيل الدخول.");
      } else if (["invalid login credentials", "invalid_credentials"].includes(loginError.message?.toLowerCase() || "")) {
        setError("البريد الإلكتروني أو كلمة المرور غير صحيحة. تحقق من بيانات الحساب وأعد المحاولة.");
      } else if (loginError.status === 429) {
        setError("تم تجاوز عدد محاولات الدخول المسموح بها مؤقتًا. انتظر قليلًا ثم أعد المحاولة.");
      } else {
        setError("تعذر تسجيل الدخول حاليًا. تحقق من الاتصال أو تواصل مع مالك النظام.");
      }
      setLoading(false);
      return;
    }

    const { data: profile } = await supabase
      .from("profiles")
      .select("role_code,permissions_json,is_active")
      .eq("id", loginData.user.id)
      .maybeSingle();

    if (!profile || !profile.is_active) {
      await supabase.auth.signOut();
      setError("الحساب غير نشط أو يحتاج إلى مراجعة مالك النظام.");
      setLoading(false);
      return;
    }

    invalidateInstantCache();
    void refreshShell();
    router.replace(firstAccessiblePath(profile.role_code, profile.permissions_json));
    router.refresh();
  };

  return (
    <main className="min-h-screen bg-[#f4f6f8] p-4 sm:p-8" dir="rtl">
      <div className="mx-auto grid min-h-[calc(100vh-4rem)] w-full max-w-6xl overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-xl lg:grid-cols-[1fr_0.9fr]">
        <aside className="relative hidden overflow-hidden bg-[#17283b] p-10 text-white lg:flex lg:flex-col lg:justify-between">
          <div className="absolute -left-20 -top-20 h-72 w-72 rounded-full border-[36px] border-white/[0.035]" />
          <div className="absolute -bottom-28 -right-20 h-80 w-80 rounded-full border-[1px] border-orange-400/20" />
          <div className="relative flex items-center gap-3">
            <div className="grid h-12 w-12 place-items-center rounded-xl bg-[#e97825] text-white"><Flame className="h-6 w-6" /></div>
            <div><p className="font-extrabold">شركة شديد</p><p className="mt-0.5 text-xs text-slate-300">نظام إدارة مواد البناء</p></div>
          </div>
          <div className="relative max-w-md py-10">
            <p className="mb-4 text-xs font-bold tracking-wide text-orange-300">بوابة الموظفين المعتمدين</p>
            <h1 className="text-4xl font-extrabold leading-tight">إدارة دقيقة.<br />وصول مضبوط.</h1>
            <p className="mt-5 max-w-sm text-sm leading-7 text-slate-300">تسجيل الدخول متاح فقط للحسابات التي أنشأها مالك النظام، وبحسب الوظيفة والصلاحيات الممنوحة.</p>
          </div>
          <div className="relative flex items-center gap-2 text-xs text-slate-300"><ShieldCheck className="h-4 w-4 text-emerald-400" />جلسة آمنة ومحمية بالصلاحيات</div>
        </aside>

        <section className="flex items-center justify-center px-5 py-10 sm:px-10 lg:px-14">
          <form onSubmit={handleLogin} className="w-full max-w-md space-y-6">
            <div className="lg:hidden">
              <div className="mb-5 grid h-12 w-12 place-items-center rounded-xl bg-[#e97825] text-white"><Flame className="h-6 w-6" /></div>
              <p className="text-sm font-bold text-orange-700">شركة شديد</p>
            </div>
            <div>
              <p className="text-xs font-bold text-orange-700">تسجيل دخول الموظفين</p>
              <h2 className="mt-2 text-3xl font-extrabold text-gray-950">مرحباً بعودتك</h2>
              <p className="mt-2 text-sm text-gray-500">أدخل بيانات الحساب التي وفرها لك مالك النظام.</p>
            </div>

            {error && <div role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">{error}</div>}

            <div className="space-y-4">
              <label className="block text-sm font-bold text-gray-800">البريد الإلكتروني
                <span className="relative mt-2 block"><Mail className="absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" /><input type="email" required dir="ltr" value={email} onChange={(event) => setEmail(event.target.value)} className="w-full rounded-lg border border-gray-300 py-3 pr-10 pl-3 text-left text-sm outline-none transition focus:border-orange-500 focus:ring-4 focus:ring-orange-100" autoComplete="username" placeholder="name@company.com" /></span>
              </label>
              <label className="block text-sm font-bold text-gray-800">كلمة المرور
                <span className="relative mt-2 block"><LockKeyhole className="absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" /><input type={showPassword ? "text" : "password"} required value={password} onChange={(event) => setPassword(event.target.value)} className="w-full rounded-lg border border-gray-300 py-3 pr-10 pl-11 text-sm outline-none transition focus:border-orange-500 focus:ring-4 focus:ring-orange-100" autoComplete="current-password" /><button type="button" onClick={() => setShowPassword((shown) => !shown)} className="absolute left-3 top-1/2 -translate-y-1/2 rounded p-1 text-gray-500 hover:bg-gray-100" aria-label={showPassword ? "إخفاء كلمة المرور" : "إظهار كلمة المرور"} title={showPassword ? "إخفاء كلمة المرور" : "إظهار كلمة المرور"}>{showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}</button></span>
              </label>
            </div>

            <Button type="submit" className="w-full py-3" disabled={loading}>
              {loading ? "جارٍ التحقق من الحساب..." : <>دخول إلى النظام <ArrowLeft className="mr-2 h-4 w-4" /></>}
            </Button>
            <p className="text-center text-xs text-gray-500">لإنشاء حساب أو استعادة كلمة المرور، تواصل مع مالك النظام.</p>
          </form>
        </section>
      </div>
    </main>
  );
}
