"use server";

import { z } from "zod";
import { getAuthenticatedProfile, hasPermission } from "@/lib/supabase/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { revalidatePath } from "next/cache";
import { effectivePermissionMap, normalizePermissionMap, permissionDefinitions } from "@/lib/auth/permissions";
import { EgyptianPhoneSchema } from "@/lib/validation";

const CreateUserSchema = z.object({
  organization_id: z.string().uuid(),
  branch_id: z.string().uuid().optional().nullable(),
  email: z.string().email("البريد الإلكتروني غير صحيح"),
  password: z.string().min(8, "كلمة المرور يجب أن لا تقل عن 8 أحرف"),
  full_name: z.string().min(3, "الاسم بالكامل مطلوب"),
  phone: EgyptianPhoneSchema,
  national_id: z.string().optional().nullable(),
  pin_code: z.string().optional().nullable(),
  role_code: z.string().regex(/^[A-Z][A-Z0-9_]{1,49}$/),
  max_discount_pct: z.number().min(0).max(100).default(0),
  warehouse_ids: z.array(z.string().uuid()).default([]),
  permissions_json: z.record(z.boolean()).default({}),
});

export type CreateUserInput = z.input<typeof CreateUserSchema>;

async function validateEmployeeScope(
  admin: ReturnType<typeof createAdminClient>,
  organizationId: string,
  branchId: string | null | undefined,
  warehouseIds: string[]
) {
  if (branchId) {
    const { data: branch, error } = await admin.from("branches")
      .select("id")
      .eq("id", branchId)
      .eq("organization_id", organizationId)
      .maybeSingle();
    if (error || !branch) throw new Error("الفرع المحدد لا يتبع المؤسسة الحالية");
  }

  const uniqueWarehouseIds = [...new Set(warehouseIds)];
  if (uniqueWarehouseIds.length !== warehouseIds.length) throw new Error("تم تحديد مخزن أكثر من مرة");
  if (uniqueWarehouseIds.length > 0) {
    const { data: matchingWarehouses, error } = await admin.from("warehouses")
      .select("id")
      .eq("organization_id", organizationId)
      .in("id", uniqueWarehouseIds);
    if (error || matchingWarehouses?.length !== uniqueWarehouseIds.length) {
      throw new Error("يوجد مخزن محدد لا يتبع المؤسسة الحالية");
    }
  }
}

export async function createUserProfile(input: CreateUserInput) {
  const validated = CreateUserSchema.parse(input);
  const { profile: actingProfile } = await getAuthenticatedProfile();

  if (validated.organization_id !== actingProfile.organization_id) {
    throw new Error("لا يمكن إنشاء موظف لمؤسسة أخرى");
  }
  if (!hasPermission(actingProfile, "admin_manage_users")) {
    throw new Error("صلاحيات إدارة الموظفين مطلوبة لإنشاء الحسابات");
  }

  if (validated.role_code === "ADMIN" && actingProfile.role_code !== "ADMIN") {
    throw new Error("تعيين مالك النظام مقتصر على المالك الحالي أو المدير الحالي");
  }

  const admin = createAdminClient();
  await validateEmployeeScope(admin, actingProfile.organization_id, validated.branch_id, validated.warehouse_ids);

  let role: { id: string; permissions_json: Record<string, boolean> } | null = null;
  if (validated.role_code !== "ADMIN") {
    const { data: roleData, error: roleError } = await admin
      .from("roles")
      .select("id,permissions_json")
      .eq("organization_id", actingProfile.organization_id)
      .eq("code", validated.role_code)
      .single();
    if (roleError || !roleData) throw new Error("الوظيفة المحددة غير موجودة");
    role = roleData;
  }

  let newUserId: string;
  try {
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

  const { error: profileError } = await admin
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
      permissions_json: role?.permissions_json || {},
      permission_overrides_json: role?.permissions_json ? null : {},
    }, { onConflict: "id" });

  if (profileError) {
    await admin.auth.admin.deleteUser(newUserId);
    throw new Error(`تعذر حفظ ملف الموظف: ${profileError.message}`);
  }

  if (role) {
    const { error: userRoleError } = await admin.from("user_roles").upsert({ user_id: newUserId, role_id: role.id });
    if (userRoleError) throw new Error(`تم إنشاء الحساب وتعذر ربط الوظيفة: ${userRoleError.message}`);
  }

  if (validated.warehouse_ids.length > 0) {
    const { error: warehouseError } = await admin.from("user_warehouse_access").insert(
      validated.warehouse_ids.map((whId) => ({
        user_id: newUserId,
        warehouse_id: whId,
        can_issue: true,
        can_receive: true,
      }))
    );
    if (warehouseError) throw new Error(`تم إنشاء الحساب وتعذر ربط المخازن: ${warehouseError.message}`);
  }

  revalidatePath("/users");
  return { success: true, userId: newUserId };
}

const RoleDefinitionSchema = z.object({
  code: z.string().regex(/^[A-Z][A-Z0-9_]{1,49}$/),
  name_ar: z.string().trim().min(2).max(100),
  description: z.string().trim().max(500).nullable().optional(),
  permissions_json: z.record(z.boolean()),
});

function validatePermissionKeys(permissions: Record<string, boolean>) {
  const allowedCodes = new Set(permissionDefinitions.map(({ code }) => code));
  if (Object.keys(permissions).some((code) => !allowedCodes.has(code))) {
    throw new Error("تحتوي الصلاحيات على قيمة غير معروفة");
  }
}

async function getAuthorizedAdminClient() {
  const { profile } = await getAuthenticatedProfile();
  if (!hasPermission(profile, "admin_manage_users")) {
    throw new Error("ليس لديك صلاحية إدارة الموظفين والوظائف");
  }
  return { admin: createAdminClient(), profile };
}

export async function getCurrentRoleName() {
  try {
    const { profile } = await getAuthenticatedProfile();
    const admin = createAdminClient();
    const { data, error } = await admin.from("roles")
      .select("name_ar")
      .eq("organization_id", profile.organization_id)
      .eq("code", profile.role_code)
      .maybeSingle();
    if (error) {
      return { success: false as const, error: "تعذر تحميل اسم الوظيفة" };
    }
    return { success: true as const, roleName: data?.name_ar || "" };
  } catch (error) {
    return {
      success: false as const,
      error: error instanceof Error ? error.message : "تعذر تحميل اسم الوظيفة",
    };
  }
}

export async function getActivityRoleNames(roleCodes: string[]) {
  try {
    const codes = [...new Set(z.array(z.string().regex(/^[A-Z][A-Z0-9_]{1,49}$/)).max(100).parse(roleCodes))];
    const { profile } = await getAuthenticatedProfile();
    if (
      profile.role_code !== "ADMIN" &&
      profile.permissions_json.page_activity_view !== true &&
      !hasPermission(profile, "admin_system_settings")
    ) {
      return { success: false as const, error: "ليس لديك صلاحية عرض أسماء الوظائف" };
    }
    if (codes.length === 0) return { success: true as const, names: {} as Record<string, string> };

    const { data, error } = await createAdminClient().from("roles")
      .select("code,name_ar")
      .eq("organization_id", profile.organization_id)
      .in("code", codes);
    if (error) return { success: false as const, error: "تعذر تحميل أسماء الوظائف" };

    return {
      success: true as const,
      names: Object.fromEntries((data || []).map((role) => [role.code, role.name_ar || role.code])),
    };
  } catch (error) {
    return {
      success: false as const,
      error: error instanceof Error ? error.message : "تعذر تحميل أسماء الوظائف",
    };
  }
}

export async function getEmployeeManagementData() {
  const { admin, profile } = await getAuthorizedAdminClient();
  const [profilesResult, rolesResult, branchesResult, warehousesResult, accessResult, authResult, orgResult] =
    await Promise.all([
      admin.from("profiles")
        .select("id,organization_id,branch_id,full_name,job_title,phone,national_id,role_code,max_discount_pct,is_active,created_at,permissions_json,permission_overrides_json")
        .eq("organization_id", profile.organization_id)
        .order("created_at", { ascending: false }),
      admin.from("roles")
        .select("id,code,name_ar,description,is_system,permissions_json")
        .eq("organization_id", profile.organization_id)
        .order("name_ar"),
      admin.from("branches")
        .select("id,name_ar")
        .eq("organization_id", profile.organization_id)
        .eq("is_active", true)
        .order("name_ar"),
      admin.from("warehouses")
        .select("id,name_ar")
        .eq("organization_id", profile.organization_id)
        .eq("is_active", true)
        .order("name_ar"),
      admin.from("user_warehouse_access")
        .select("user_id,warehouse_id,can_issue,can_receive,warehouses(name_ar)"),
      admin.auth.admin.listUsers({ page: 1, perPage: 1000 }),
      admin.from("organizations").select("settings").eq("id", profile.organization_id).maybeSingle(),
    ]);

  const error = profilesResult.error || rolesResult.error || branchesResult.error ||
    warehousesResult.error || accessResult.error || authResult.error;
  if (error) throw new Error(`تعذر تحميل بيانات إدارة الموظفين: ${error.message}`);

  const branches = branchesResult.data || [];
  const warehouses = warehousesResult.data || [];
  const employeeProfiles = profilesResult.data || [];
  const branchNames = new Map(branches.map((branch) => [branch.id, branch.name_ar]));
  const warehouseNames = new Map(warehouses.map((warehouse) => [warehouse.id, warehouse.name_ar]));
  const rolePermissionsByCode = new Map((rolesResult.data || []).map((role) => [role.code, role.permissions_json as Record<string, boolean>]));
  const emails = new Map((authResult.data.users || []).map((user) => [user.id, user.email || ""]));
  const accessByUser = new Map<string, Array<{ id: string; name: string; can_issue: boolean; can_receive: boolean }>>();

  for (const access of accessResult.data || []) {
    const entries = accessByUser.get(access.user_id) || [];
    entries.push({
      id: access.warehouse_id,
      name: warehouseNames.get(access.warehouse_id) || "مخزن غير نشط",
      can_issue: access.can_issue,
      can_receive: access.can_receive,
    });
    accessByUser.set(access.user_id, entries);
  }

  return {
    organizationId: profile.organization_id,
    defaultBranchId: profile.branch_id,
    adminDisplayName: String((orgResult.data?.settings as any)?.system_admin_name || ""),
    users: employeeProfiles.map((employee) => {
      const rolePermissions = rolePermissionsByCode.get(employee.role_code) || {};
      const overrides = employee.permission_overrides_json || employee.permissions_json || {};
      return {
        ...employee,
        effective_permissions_json: effectivePermissionMap(rolePermissions, overrides as Record<string, boolean>),
        email: emails.get(employee.id) || "",
        branch_name: employee.branch_id ? branchNames.get(employee.branch_id) || "غير محدد" : "غير محدد",
        warehouses: accessByUser.get(employee.id) || [],
      };
    }),
    actingRoleCode: profile.role_code,
    roles: rolesResult.data || [],
    branches,
    warehouses,
  };
}

const EmployeeDetailsSchema = z.object({
  user_id: z.string().uuid(),
  full_name: z.string().trim().min(3).max(100),
  phone: EgyptianPhoneSchema,
  national_id: z.string().trim().max(20).nullable(),
  branch_id: z.string().uuid().nullable(),
  role_code: z.string().regex(/^[A-Z][A-Z0-9_]{1,49}$/),
  max_discount_pct: z.number().min(0).max(100),
  warehouse_ids: z.array(z.string().uuid()).max(100),
});

export async function updateEmployeeDetails(input: z.input<typeof EmployeeDetailsSchema>) {
  const validated = EmployeeDetailsSchema.parse(input);
  const { admin, profile } = await getAuthorizedAdminClient();
  if (validated.user_id === profile.id && validated.role_code !== "ADMIN") {
    throw new Error("لا يمكن تغيير وظيفة مالك النظام من حسابه");
  }

  const { data: existing, error: existingError } = await admin.from("profiles")
    .select("role_code,permission_overrides_json")
    .eq("id", validated.user_id)
    .eq("organization_id", profile.organization_id)
    .single();
  if (existingError || !existing) throw new Error("الموظف غير موجود");
  if ((existing.role_code === "ADMIN" || validated.role_code === "ADMIN") && profile.role_code !== "ADMIN") {
    throw new Error("تعيين أو تعديل حساب مالك النظام مقتصر على المالك أو المدير");
  }

  await validateEmployeeScope(admin, profile.organization_id, validated.branch_id, validated.warehouse_ids);

  if (existing.role_code === "ADMIN" && validated.role_code !== "ADMIN") {
    const { count } = await admin.from("profiles")
      .select("id", { count: "exact", head: true })
      .eq("organization_id", profile.organization_id)
      .eq("role_code", "ADMIN")
      .eq("is_active", true);
    if ((count || 0) <= 1) throw new Error("لا يمكن إسقاط آخر مالك نشط للنظام");
  }

  let rolePermissions: Record<string, boolean> | null = null;
  if (validated.role_code !== "ADMIN") {
    const { data: role, error: roleError } = await admin.from("roles")
      .select("permissions_json")
      .eq("organization_id", profile.organization_id)
      .eq("code", validated.role_code)
      .single();
    if (roleError || !role) throw new Error("الوظيفة المحددة غير موجودة");
    rolePermissions = role.permissions_json as Record<string, boolean>;
  }

  const roleChanged = existing.role_code !== validated.role_code;
  const { error } = await admin.from("profiles").update({
    full_name: validated.full_name,
    phone: validated.phone,
    national_id: validated.national_id || null,
    branch_id: validated.branch_id,
    role_code: validated.role_code,
    max_discount_pct: validated.max_discount_pct,
    ...(roleChanged && !existing.permission_overrides_json
      ? { permissions_json: rolePermissions || {} }
      : {}),
    updated_at: new Date().toISOString(),
  }).eq("id", validated.user_id).eq("organization_id", profile.organization_id);
  if (error) throw new Error(`تعذر حفظ بيانات الموظف: ${error.message}`);

  const { error: clearAccessError } = await admin.from("user_warehouse_access")
    .delete()
    .eq("user_id", validated.user_id);
  if (clearAccessError) throw new Error(`تعذر تحديث المخازن: ${clearAccessError.message}`);

  if (validated.warehouse_ids.length > 0) {
    const { error: accessError } = await admin.from("user_warehouse_access").insert(
      validated.warehouse_ids.map((warehouse_id) => ({
        user_id: validated.user_id,
        warehouse_id,
        can_issue: true,
        can_receive: true,
      }))
    );
    if (accessError) throw new Error(`تعذر حفظ صلاحيات المخازن: ${accessError.message}`);
  }

  if (validated.role_code !== "ADMIN") {
    await admin.from("user_roles").delete().eq("user_id", validated.user_id);
    const { data: roleRecord } = await admin.from("roles")
      .select("id")
      .eq("organization_id", profile.organization_id)
      .eq("code", validated.role_code)
      .single();
    if (roleRecord) {
      await admin.from("user_roles").upsert({ user_id: validated.user_id, role_id: roleRecord.id });
    }
  }

  revalidatePath("/users");
  return { success: true };
}

export async function saveRoleDefinition(input: z.input<typeof RoleDefinitionSchema>) {
  const validated = RoleDefinitionSchema.parse(input);
  validatePermissionKeys(validated.permissions_json);
  const { admin, profile } = await getAuthorizedAdminClient();

  if (validated.code === "ADMIN" && profile.role_code !== "ADMIN") {
    throw new Error("لا يمكن تعديل صلاحيات مالك النظام");
  }

  const { error } = await admin.from("roles").upsert({
    organization_id: profile.organization_id,
    code: validated.code,
    name_ar: validated.name_ar,
    description: validated.description || null,
    permissions_json: validated.permissions_json,
    is_system: ["ADMIN", "ACCOUNTANT", "WAREHOUSE_KEEPER", "CASHIER", "STAFF"].includes(validated.code),
  }, { onConflict: "organization_id,code" });

  if (error) throw new Error(`تعذر حفظ الوظيفة: ${error.message}`);

  const { error: employeesError } = await admin.from("profiles")
    .update({ permissions_json: validated.permissions_json })
    .eq("organization_id", profile.organization_id)
    .eq("role_code", validated.code)
    .is("permission_overrides_json", null);

  if (employeesError) throw new Error(`تم حفظ الوظيفة وتعذر تحديث الموظفين: ${employeesError.message}`);
  revalidatePath("/users");
  return { success: true };
}

export async function deleteRoleDefinition(code: string) {
  const { admin, profile } = await getAuthorizedAdminClient();
  if (!/^[A-Z][A-Z0-9_]{1,49}$/.test(code)) throw new Error("رمز الوظيفة غير صحيح");

  const { data: role, error: roleError } = await admin.from("roles")
    .select("id,is_system")
    .eq("organization_id", profile.organization_id)
    .eq("code", code)
    .single();
  if (roleError || !role) throw new Error("الوظيفة غير موجودة");
  if (role.is_system) throw new Error("لا يمكن حذف الوظائف الأساسية");

  const { count, error: employeesError } = await admin.from("profiles")
    .select("id", { count: "exact", head: true })
    .eq("organization_id", profile.organization_id)
    .eq("role_code", code);
  if (employeesError) throw new Error(employeesError.message);
  if (count) throw new Error("لا يمكن حذف وظيفة مرتبطة بموظفين");

  const { error } = await admin.from("roles").delete().eq("id", role.id);
  if (error) throw new Error(`تعذر حذف الوظيفة: ${error.message}`);
  revalidatePath("/users");
  return { success: true };
}

export async function updateEmployeePermissions(userId: string, permissions: Record<string, boolean>) {
  try {
    const normalizedPermissions = normalizePermissionMap(permissions);
    const { admin, profile } = await getAuthorizedAdminClient();
    const { data: employee, error: employeeError } = await admin.from("profiles")
      .select("id,role_code")
      .eq("id", userId)
      .eq("organization_id", profile.organization_id)
      .maybeSingle();
    if (employeeError || !employee) {
      return { success: false as const, error: "الموظف غير موجود" };
    }
    if (employee.role_code === "ADMIN" && profile.role_code !== "ADMIN") {
      return { success: false as const, error: "حساب مالك النظام لا يُدار من موظف غير مالك" };
    }

    const { error } = await admin.from("profiles").update({
      permissions_json: normalizedPermissions,
      permission_overrides_json: normalizedPermissions,
      updated_at: new Date().toISOString(),
    }).eq("id", userId).eq("organization_id", profile.organization_id);
    if (error) {
      return { success: false as const, error: `تعذر حفظ صلاحيات الموظف: ${error.message}` };
    }
    revalidatePath("/users");
    return { success: true as const };
  } catch (error) {
    return {
      success: false as const,
      error: error instanceof Error ? error.message : "تعذر حفظ صلاحيات الموظف",
    };
  }
}

export async function setEmployeeActive(userId: string, isActive: boolean) {
  const { admin, profile } = await getAuthorizedAdminClient();

  const { data: employee, error: employeeError } = await admin.from("profiles")
    .select("id,role_code")
    .eq("id", userId)
    .eq("organization_id", profile.organization_id)
    .single();
  if (employeeError || !employee) throw new Error("الموظف غير موجود");
  if (employee.role_code === "ADMIN" && profile.role_code !== "ADMIN") {
    throw new Error("حساب مالك النظام لا يُدار من موظف غير مالك");
  }
  if (userId === profile.id && !isActive) throw new Error("لا يمكنك تعطيل حسابك الحالي");
  if (!isActive && employee.role_code === "ADMIN") {
    const { count } = await admin.from("profiles")
      .select("id", { count: "exact", head: true })
      .eq("organization_id", profile.organization_id)
      .eq("role_code", "ADMIN")
      .eq("is_active", true);
    if ((count || 0) <= 1) throw new Error("لا يمكن تعطيل آخر مالك نشط للنظام");
  }

  const { error: authError } = await admin.auth.admin.updateUserById(userId, {
    ban_duration: isActive ? "none" : "876000h",
  });
  if (authError) throw new Error(`تعذر تحديث حالة تسجيل الدخول: ${authError.message}`);

  const { error } = await admin.from("profiles").update({
    is_active: isActive,
    updated_at: new Date().toISOString(),
  }).eq("id", userId).eq("organization_id", profile.organization_id);
  if (error) throw new Error(`تعذر حفظ حالة الموظف: ${error.message}`);
  revalidatePath("/users");
  return { success: true };
}

export async function updateEmployeePassword(userId: string, password: string) {
  if (password.length < 8) throw new Error("كلمة المرور يجب ألا تقل عن 8 أحرف");
  const { admin, profile } = await getAuthorizedAdminClient();
  const { data: employee, error: employeeError } = await admin.from("profiles")
    .select("id,role_code")
    .eq("id", userId)
    .eq("organization_id", profile.organization_id)
    .single();
  if (employeeError || !employee) throw new Error("الموظف غير موجود");
  if (employee.role_code === "ADMIN" && profile.role_code !== "ADMIN") {
    throw new Error("حساب مالك النظام لا يُدار من موظف غير مالك");
  }

  const { error } = await admin.auth.admin.updateUserById(userId, { password });
  if (error) throw new Error(`تعذر تغيير كلمة المرور: ${error.message}`);
  revalidatePath("/users");
  return { success: true };
}

export type EmployeeDeletionCheck =
  | {
      canDelete: true;
      employeeName: string;
      isAdmin: boolean;
    }
  | {
      canDelete: false;
      employeeName: string;
      reason: string;
      blockers: Array<{ label: string; count: number }>;
      totalDocuments: number;
      canDisableInstead: boolean;
    };

const EMPLOYEE_REFERENCE_CHECKS: Array<{ table: string; column: string; label: string }> = [
  { table: "sales_invoices", column: "created_by", label: "فواتير مبيعات" },
  { table: "sales_invoices", column: "approved_by", label: "فواتير معتمدة" },
  { table: "sales_invoices", column: "delivered_by_id", label: "أوامر توصيل" },
  { table: "sales_invoices", column: "loaded_by_id", label: "حركات تحميل" },
  { table: "sales_invoices", column: "carried_by_id", label: "حركات عتالة" },
  { table: "goods_receipts", column: "received_by", label: "أذون استلام" },
  { table: "receipts", column: "received_by", label: "سندات قبض" },
  { table: "payments", column: "paid_by", label: "سندات صرف" },
  { table: "expenses", column: "created_by", label: "مصروفات" },
  { table: "stock_movements", column: "created_by", label: "حركات مخزون" },
  { table: "reservations", column: "created_by", label: "حجوزات" },
  { table: "sales_returns", column: "approved_by", label: "مرتجعات مبيعات" },
  { table: "quotations", column: "created_by", label: "عروض أسعار" },
  { table: "attendance_records", column: "employee_id", label: "سجلات حضور وانصراف" },
  { table: "employee_ledger_entries", column: "employee_id", label: "حركات مالية للموظف" },
  { table: "supplier_transactions", column: "created_by", label: "حركات موردين" },
  { table: "inventory_snapshots", column: "created_by", label: "لقطات جرد" },
  { table: "delivery_targets", column: "employee_id", label: "أهداف توصيل" },
];

async function inspectEmployeeDeletion(
  admin: ReturnType<typeof createAdminClient>,
  actingProfile: Awaited<ReturnType<typeof getAuthenticatedProfile>>["profile"],
  targetId: string
): Promise<EmployeeDeletionCheck> {
  if (targetId === actingProfile.id) {
    return {
      canDelete: false,
      employeeName: actingProfile.full_name,
      reason: "لا يمكنك حذف حسابك الحالي.",
      blockers: [],
      totalDocuments: 0,
      canDisableInstead: false,
    };
  }

  const { data: employee, error: employeeError } = await admin
    .from("profiles")
    .select("id, full_name, role_code, is_active")
    .eq("id", targetId)
    .eq("organization_id", actingProfile.organization_id)
    .maybeSingle();

  if (employeeError || !employee) {
    return {
      canDelete: false,
      employeeName: "",
      reason: "حساب الموظف غير موجود في هذه المؤسسة.",
      blockers: [],
      totalDocuments: 0,
      canDisableInstead: false,
    };
  }

  if (employee.role_code === "ADMIN") {
    if (actingProfile.role_code !== "ADMIN") {
      return {
        canDelete: false,
        employeeName: employee.full_name,
        reason: "حذف حساب مالك النظام مقتصر على المالك الحالي.",
        blockers: [],
        totalDocuments: 0,
        canDisableInstead: false,
      };
    }
    const { count } = await admin
      .from("profiles")
      .select("id", { count: "exact", head: true })
      .eq("organization_id", actingProfile.organization_id)
      .eq("role_code", "ADMIN")
      .eq("is_active", true);
    if ((count || 0) <= 1) {
      return {
        canDelete: false,
        employeeName: employee.full_name,
        reason: "لا يمكن حذف آخر مالك نشط للنظام.",
        blockers: [],
        totalDocuments: 0,
        canDisableInstead: false,
      };
    }
  }

  const checkResults = await Promise.all(
    EMPLOYEE_REFERENCE_CHECKS.map(async (check) => {
      const { count, error } = await admin
        .from(check.table)
        .select("*", { count: "exact", head: true })
        .eq(check.column, targetId);
      if (error) {
        return { label: check.label, count: 0, error: error.message };
      }
      return { label: check.label, count: count || 0, error: null };
    })
  );

  const failedCheck = checkResults.find((r) => r.error);
  if (failedCheck) {
    return {
      canDelete: false,
      employeeName: employee.full_name,
      reason: `تعذر التحقق من المستندات المرتبطة بالموظف «${employee.full_name}» (${failedCheck.label}). تم منع الحذف للحفاظ على سلامة السجلات.`,
      blockers: [],
      totalDocuments: 0,
      canDisableInstead: Boolean(employee.is_active),
    };
  }

  const blockers = checkResults
    .filter((r) => r.count > 0)
    .map((r) => ({ label: r.label, count: r.count }));

  if (blockers.length > 0) {
    const totalDocuments = blockers.reduce((sum, item) => sum + item.count, 0);
    const details = blockers.map((item) => `${item.label} (${item.count})`).join("، ");
    return {
      canDelete: false,
      employeeName: employee.full_name,
      reason: `لا يمكن حذف الموظف «${employee.full_name}» لارتباطه بـ ${totalDocuments} مستند مسجل: ${details}. ستبقى جميع المستندات محفوظة، ويمكنك تعطيل الحساب بدلاً من الحذف.`,
      blockers,
      totalDocuments,
      canDisableInstead: Boolean(employee.is_active),
    };
  }

  return {
    canDelete: true,
    employeeName: employee.full_name,
    isAdmin: employee.role_code === "ADMIN",
  };
}

export async function checkEmployeeDeletionStatus(userId: string): Promise<EmployeeDeletionCheck> {
  try {
    const parsedId = z.string().uuid("معرف الموظف غير صحيح.").safeParse(userId);
    if (!parsedId.success) {
      return {
        canDelete: false,
        employeeName: "",
        reason: "معرف الموظف غير صحيح.",
        blockers: [],
        totalDocuments: 0,
        canDisableInstead: false,
      };
    }
    const { admin, profile } = await getAuthorizedAdminClient();
    return await inspectEmployeeDeletion(admin, profile, parsedId.data);
  } catch (reason) {
    return {
      canDelete: false,
      employeeName: "",
      reason: reason instanceof Error ? reason.message : "تعذر فحص حالة حذف الموظف.",
      blockers: [],
      totalDocuments: 0,
      canDisableInstead: false,
    };
  }
}

export async function deleteEmployeeAccount(userId: string): Promise<
  | { success: true; message: string }
  | { success: false; error: string }
> {
  try {
    const parsedId = z.string().uuid("معرف الموظف غير صحيح.").safeParse(userId);
    if (!parsedId.success) {
      return { success: false, error: "معرف الموظف غير صحيح." };
    }

    const { admin, profile } = await getAuthorizedAdminClient();
    const targetId = parsedId.data;

    const check = await inspectEmployeeDeletion(admin, profile, targetId);
    if (!check.canDelete) {
      return { success: false, error: check.reason };
    }

    const employeeName = check.employeeName;

    await Promise.all([
      admin.from("user_warehouse_access").delete().eq("user_id", targetId),
      admin.from("user_roles").delete().eq("user_id", targetId),
      admin.from("attendance_qr_challenges").delete().eq("created_by", targetId),
    ]);

    const { error: profileDeleteErr } = await admin
      .from("profiles")
      .delete()
      .eq("id", targetId)
      .eq("organization_id", profile.organization_id);

    if (profileDeleteErr) {
      if (profileDeleteErr.code === "23503") {
        return {
          success: false,
          error: `لا يمكن حذف الموظف «${employeeName}» لارتباطه بسجلات في النظام. يمكنك تعطيل الحساب بدلاً من الحذف.`,
        };
      }
      return { success: false, error: `تعذر حذف ملف الموظف: ${profileDeleteErr.message}` };
    }

    const { error: authDeleteErr } = await admin.auth.admin.deleteUser(targetId);
    if (authDeleteErr && !/not found/i.test(authDeleteErr.message || "")) {
      return {
        success: false,
        error: `تم حذف ملف الموظف لكن تعذر حذف حساب الدخول: ${authDeleteErr.message}`,
      };
    }

    revalidatePath("/users");
    revalidatePath("/attendance");
    revalidatePath("/delivery");
    return {
      success: true,
      message: `تم حذف حساب الموظف «${employeeName}» نهائياً بنجاح.`,
    };
  } catch (reason) {
    return {
      success: false,
      error: reason instanceof Error ? reason.message : "تعذر حذف حساب الموظف.",
    };
  }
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

  const { data: employee, error: employeeError } = await supabase.from("profiles")
    .select("role_code")
    .eq("id", params.userId)
    .eq("organization_id", actingProfile.organization_id)
    .maybeSingle();
  if (employeeError || !employee) throw new Error("الموظف غير موجود");
  if ((employee.role_code === "ADMIN" || params.role_code === "ADMIN") && actingProfile.role_code !== "ADMIN") {
    throw new Error("حساب مالك النظام لا يُدار من موظف غير مالك");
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

  const { data: employee, error: employeeError } = await supabase.from("profiles")
    .select("role_code")
    .eq("id", userId)
    .eq("organization_id", actingProfile.organization_id)
    .maybeSingle();
  if (employeeError || !employee) throw new Error("الموظف غير موجود");
  if (employee.role_code === "ADMIN" && actingProfile.role_code !== "ADMIN") {
    throw new Error("حساب مالك النظام لا يُدار من موظف غير مالك");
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
