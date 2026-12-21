"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { Home, LogOut, ShieldX } from "lucide-react";
import { Button } from "@/components/ui/button";
import { createClient } from "@/lib/supabase/client";

export default function AccessDeniedPage() {
  const router = useRouter();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const signOut = async () => {
    setLoading(true);
    setError("");
    try {
      const { error: signOutError } = await createClient().auth.signOut({ scope: "local" });
      if (signOutError) {
        setError("تعذر تسجيل الخروج. حاول مرة أخرى.");
        setLoading(false);
        return;
      }
      router.replace("/login");
      router.refresh();
    } catch {
      setError("تعذر تسجيل الخروج. حاول مرة أخرى.");
      setLoading(false);
    }
  };

  return (
    <main className="min-h-screen bg-[#f7f8fa] flex items-center justify-center p-5" dir="rtl">
      <section className="w-full max-w-md rounded-xl border border-gray-200 bg-white p-8 text-center shadow-sm">
        <div className="mx-auto mb-5 grid h-14 w-14 place-items-center rounded-full bg-rose-50 text-rose-600">
          <ShieldX className="h-7 w-7" />
        </div>
        <h1 className="text-xl font-extrabold text-gray-900">لا تملك صلاحية الوصول</h1>
        <p className="mt-2 text-sm leading-6 text-gray-600">
          هذا الحساب غير نشط أو لا يملك صلاحية فتح الصفحة المطلوبة. تواصل مع مالك النظام لتحديث حسابك.
        </p>
        {error && <p role="alert" className="mt-4 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-bold text-rose-800">{error}</p>}
        <div className="mt-6 flex flex-col gap-2.5">
          <Link
            href="/"
            className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-lg border border-gray-200 bg-white px-4 text-sm font-bold text-gray-800 transition-colors hover:bg-gray-50"
          >
            <Home className="h-4 w-4" />
            العودة إلى لوحة التحكم
          </Link>
          <Button type="button" className="w-full" onClick={signOut} disabled={loading}>
            <LogOut className="ml-2 h-4 w-4" />
            {loading ? "جارٍ تسجيل الخروج..." : "تسجيل الخروج"}
          </Button>
        </div>
      </section>
    </main>
  );
}