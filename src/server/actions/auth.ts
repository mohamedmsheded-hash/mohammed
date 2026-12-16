"use server";

import { cookies } from "next/headers";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";

async function clearAuthCookies() {
  const cookieStore = await cookies();
  cookieStore.delete("erp_mw_ctx");
  cookieStore.getAll()
    .filter((cookie) => cookie.name.startsWith("sb-") && cookie.name.includes("-auth-token"))
    .forEach((cookie) => cookieStore.delete(cookie.name));
}

export async function signOutAction() {
  try {
    const supabase = await createClient();
    const { error } = await supabase.auth.signOut({ scope: "local" });
    await clearAuthCookies();
    revalidatePath("/", "layout");

    if (error) {
      return { success: false as const, error: "تعذر إنهاء جلسة الدخول بالكامل. أعد المحاولة." };
    }
    return { success: true as const };
  } catch {
    try {
      await clearAuthCookies();
    } catch {
      // The browser-side sign-out still clears the local session.
    }
    return { success: false as const, error: "تعذر إنهاء جلسة الدخول بالكامل. أعد المحاولة." };
  }
}
