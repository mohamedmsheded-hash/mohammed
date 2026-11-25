"use server";

import { z } from "zod";
import { getAuthenticatedProfile, hasPermission } from "@/lib/supabase/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { revalidatePath } from "next/cache";

const CreateUserSchema = z.object({
  organization_id: z.string().uuid(),
  branch_id: z.string().uuid().optional().nullable(),
  email: z.string().email("البريد الإلكتروني غير صحيح"),
  password: z.string().min(6, "كلمة المرور يجب أن لا تقل عن 6 أحرف"),
  full_name: z.string().min(3, "الاسم بالكامل مطلوب"),
  phone: z.string().min(8, "رقم الهاتف مطلوب"),
  national_id: z.string().optional().nullable(),
  pin_code: z.string().optional().nullable(),
  role_code: z.enum(["ADMIN", "ACCOUNTANT", "WAREHOUSE_KEEPER", "CASHIER", "STAFF"]),
  max_discount_pct: z.number().min(0).max(100).default(0),
  warehouse_ids: z.array(z.string().uuid()).default([]),
  permissions_json: z.record(z.boolean()).default({}),
});

export type CreateUserInput = z.input<typeof CreateUserSchema>;

export async function createUserProfile(input: CreateUserInput) {
  const validated = CreateUserSchema.parse(input);
  const { supabase, profile: actingProfile } = await getAuthenticatedProfile();

  if (validated.organization_id !== actingProfile.organization_id) {
    throw new Error("لا يمكن إنشاء موظف لمؤسسة أخرى");
  }
  if (!hasPermission(actingProfile, "admin_manage_users")) {
    throw new Error("صلاحيات إدارة الموظفين مطلوبة لإنشاء الحسابات");
  }

  let newUserId: string;
  try {
    const admin = createAdminClient();
    const { data: createdAuth, error: authErr } = await admin.auth.admin.createUser({
      email: validated.email,
      password: validated.password,
      email_confirm: true,
      user_metadata: {
        organization_id: validated.organization_id,
        branch_id: validated.branch_id || actingProfile.branch_id,
        full_name: validated.full_name,
        role_code: validated.role_code,
      },
    });
    if (authErr || !createdAuth.user) {
      throw new Error(authErr?.message || "فشل إنشاء مستخدم المصادقة");
    }
    newUserId = createdAuth.user.id;
  } catch (err: any) {
    throw new Error(
      err?.message?.includes("SUPABASE_SERVICE_ROLE_KEY")
        ? "مطلوب مفتاح SUPABASE_SERVICE_ROLE_KEY في متغيرات السيرفر لإنشاء حساب موظف جديد مباشرة، أو أنشئ المستخدم من Supabase Auth."
        : `تعذر إنشاء حساب الموظف: ${err?.message}`
    );
  }

  await supabase
    .from("profiles")
    .upsert({
      id: newUserId,
      organization_id: validated.organization_id,
      branch_id: validated.branch_id || actingProfile.branch_id,
      full_name: validated.full_name,
      phone: validated.phone,
      national_id: validated.national_id || null,
      pin_code: validated.pin_code || null,
      role_code: validated.role_code,
      max_discount_pct: validated.max_discount_pct,
      is_active: true,
      permissions_json: validated.permissions_json,
    });

  if (validated.warehouse_ids.length > 0) {
    await supabase.from("user_warehouse_access").insert(
      validated.warehouse_ids.map((whId) => ({
        user_id: newUserId,
        warehouse_id: whId,
        can_issue: true,
        can_receive: true,
      }))
    );
  }

  revalidatePath("/users");
  return { success: true, userId: newUserId };
}

export async function updateEmployeeProfileAction(params: {
  userId: string;
  full_name: string;
  phone: string;
  national_id?: string | null;
  pin_code?: string | null;
  role_code: string;
  branch_id?: string | null;
  max_discount_pct: number;
  is_active: boolean;
  permissions_json: Record<string, boolean>;
  warehouse_ids: string[];
}) {
  const { supabase, profile: actingProfile } = await getAuthenticatedProfile();

  if (!hasPermission(actingProfile, "admin_manage_users")) {
    throw new Error("ليس لديك صلاحية تعديل بيانات وصلاحيات الموظفين");
  }

  const { error } = await supabase
    .from("profiles")
    .update({
      full_name: params.full_name,
      phone: params.phone,
      national_id: params.national_id || null,
      pin_code: params.pin_code || null,
      role_code: params.role_code,
      branch_id: params.branch_id || actingProfile.branch_id,
      max_discount_pct: params.max_discount_pct,
      is_active: params.is_active,
      permissions_json: params.permissions_json,
      updated_at: new Date().toISOString(),
    })
    .eq("id", params.userId)
    .eq("organization_id", actingProfile.organization_id);

  if (error) throw new Error(`فشل حفظ تعديلات الموظف: ${error.message}`);

  await supabase.from("user_warehouse_access").delete().eq("user_id", params.userId);
  if (params.warehouse_ids.length > 0) {
    await supabase.from("user_warehouse_access").insert(
      params.warehouse_ids.map((whId) => ({
        user_id: params.userId,
        warehouse_id: whId,
        can_issue: true,
        can_receive: true,
      }))
    );
  }

  await supabase.from("audit_logs").insert({
    organization_id: actingProfile.organization_id,
    user_id: actingProfile.id,
    action: "UPDATE_USER_PERMISSIONS",
    entity_name: "profiles",
    entity_id: params.userId,
    new_values: { role_code: params.role_code, is_active: params.is_active, permissions_json: params.permissions_json },
  });

  revalidatePath("/users");
  return { success: true };
}

export async function updateUserWarehouseAccess(
  userId: string,
  warehouseIds: string[]
) {
  const { supabase, profile: actingProfile } = await getAuthenticatedProfile();

  if (!hasPermission(actingProfile, "admin_manage_users")) {
    throw new Error("صلاحيات المدير العام مطلوبة لتعديل صلاحيات المخازن");
  }

  await supabase.from("user_warehouse_access").delete().eq("user_id", userId);

  if (warehouseIds.length > 0) {
    const rows = warehouseIds.map((whId) => ({
      user_id: userId,
      warehouse_id: whId,
      can_issue: true,
      can_receive: true,
    }));
    await supabase.from("user_warehouse_access").insert(rows);
  }

  revalidatePath("/users");
  return { success: true };
}
