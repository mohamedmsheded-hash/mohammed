import { createClient } from "@/lib/supabase/server";

export type PermissionKey =
  | "page_returns_view"
  | "page_delivery_view"
  | "sales_create"
  | "sales_approve"
  | "sales_edit"
  | "sales_discount"
  | "sales_cancel"
  | "sales_return_approve"
  | "qr_scan_reservation"
  | "scrap_custom_price"
  | "purchases_create"
  | "purchases_weighbridge"
  | "purchases_landed_cost"
  | "inventory_dispatch"
  | "inventory_transfer"
  | "inventory_adjust"
  | "inventory_scrap_access"
  | "finance_receipt"
  | "finance_payment"
  | "finance_view_ledger"
  | "finance_verify_transfers"
  | "pricing_edit"
  | "pricing_add_product"
  | "reports_view_profit"
  | "reports_view_debts"
  | "reports_export_excel"
  | "admin_manage_users"
  | "attendance_manage"
  | "attendance_register"
  | "admin_system_settings";

export interface AuthenticatedProfile {
  id: string;
  organization_id: string;
  branch_id: string | null;
  full_name: string;
  role_code: string;
  max_discount_pct: number;
  is_active: boolean;
  permissions_json: Record<string, boolean>;
}

export function hasPermission(
  profile: Pick<AuthenticatedProfile, "role_code" | "permissions_json"> | null | undefined,
  permission: PermissionKey
): boolean {
  if (!profile) return false;
  if (profile.role_code === "ADMIN") return true;
  if (profile.permissions_json && typeof profile.permissions_json[permission] === "boolean") {
    return profile.permissions_json[permission];
  }
  return false;
}

export async function getAuthenticatedProfile() {
  const supabase = await createClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    throw new Error("يجب تسجيل الدخول أولًا");
  }

  const { data: profile, error: profileError } = await supabase
    .from("profiles")
    .select("id, organization_id, branch_id, full_name, role_code, max_discount_pct, is_active, permissions_json")
    .eq("id", user.id)
    .eq("is_active", true)
    .single();

  if (profileError || !profile) {
    throw new Error("حساب الموظف غير موجود أو غير نشط");
  }

  return {
    supabase,
    user,
    profile: {
      ...profile,
      max_discount_pct: Number(profile.max_discount_pct || 0),
      permissions_json: (profile.permissions_json || {}) as Record<string, boolean>,
    } as AuthenticatedProfile,
  };
}
