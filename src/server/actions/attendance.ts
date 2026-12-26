"use server";

import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import { getAuthenticatedProfile, hasPermission } from "@/lib/supabase/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { revalidatePath } from "next/cache";

const AttendanceDateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const AttendanceEventSchema = z.enum(["CHECK_IN", "CHECK_OUT"]);
type AttendanceEvent = z.infer<typeof AttendanceEventSchema>;

class AttendanceRegistrationError extends Error {}

function requireAttendanceRegistration(profile: Awaited<ReturnType<typeof getAuthenticatedProfile>>["profile"]) {
  if (!hasPermission(profile, "attendance_register") && !hasPermission(profile, "attendance_manage")) {
    throw new AttendanceRegistrationError("ليس لديك صلاحية تسجيل الحضور والانصراف");
  }
}

function dateInTimezone(timezone: string, date = new Date()) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const value = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  return `${value.year}-${value.month}-${value.day}`;
}

function tokenDigest(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

async function getOrganizationTimezone(supabase: Awaited<ReturnType<typeof getAuthenticatedProfile>>["supabase"], organizationId: string) {
  const { data } = await supabase.from("organizations")
    .select("timezone")
    .eq("id", organizationId)
    .maybeSingle();
  return data?.timezone || "Africa/Cairo";
}

export async function getAttendanceData(dateInput?: string) {
  const { supabase, profile } = await getAuthenticatedProfile();
  const canManage = hasPermission(profile, "attendance_manage");
  const canRegisterAttendance = hasPermission(profile, "attendance_register") || canManage;
  if (!profile.permissions_json.page_attendance_view && !canRegisterAttendance && profile.role_code !== "ADMIN") {
    throw new Error("ليس لديك صلاحية عرض الحضور");
  }

  const timezone = await getOrganizationTimezone(supabase, profile.organization_id);
  const today = dateInTimezone(timezone);
  const selectedDate = dateInput ? AttendanceDateSchema.parse(dateInput) : today;
  const parsedDate = new Date(`${selectedDate}T00:00:00.000Z`);
  if (Number.isNaN(parsedDate.getTime()) || parsedDate.toISOString().slice(0, 10) !== selectedDate) {
    throw new Error("التاريخ المحدد غير صحيح");
  }

  const ownRecordsResult = await supabase.from("attendance_records")
    .select("id,event_type,recorded_at,attendance_day,branch_id")
    .eq("organization_id", profile.organization_id)
    .eq("employee_id", profile.id)
    .eq("attendance_day", selectedDate)
    .order("recorded_at", { ascending: true });
  if (ownRecordsResult.error) throw new Error(`تعذر تحميل سجل حضورك: ${ownRecordsResult.error.message}`);

  let branches: Array<{ id: string; name_ar: string }> = [];
  let records: Array<{ id: string; employee_id: string; employee_name: string; branch_id: string; branch_name: string; event_type: "CHECK_IN" | "CHECK_OUT"; recorded_at: string }> = [];
  let employees: Array<{ id: string; full_name: string; role_code: string | null; job_title: string | null; branch_id: string | null }> = [];
  let adminDisplayName = "";

  if (canManage) {
    const admin = createAdminClient();
    const [branchResult, recordResult, empResult, orgResult] = await Promise.all([
      supabase.from("branches")
        .select("id,name_ar")
        .eq("organization_id", profile.organization_id)
        .eq("is_active", true)
        .order("name_ar"),
      admin.from("attendance_records")
        .select("id,employee_id,branch_id,event_type,recorded_at")
        .eq("organization_id", profile.organization_id)
        .eq("attendance_day", selectedDate)
        .order("recorded_at", { ascending: true }),
      admin.from("profiles")
        .select("id,full_name,role_code,job_title,branch_id")
        .eq("organization_id", profile.organization_id)
        .eq("is_active", true)
        .order("full_name"),
      supabase.from("organizations").select("settings").eq("id", profile.organization_id).maybeSingle(),
    ]);
    adminDisplayName = String((orgResult.data?.settings as any)?.system_admin_name || "");
    if (branchResult.error || recordResult.error) {
      throw new Error(`تعذر تحميل تقرير الحضور: ${branchResult.error?.message || recordResult.error?.message}`);
    }
    branches = branchResult.data || [];
    employees = empResult.data || [];
    const employeeIds = [...new Set((recordResult.data || []).map((record) => record.employee_id))];
    const employeeResult = employeeIds.length
      ? await admin.from("profiles")
          .select("id,full_name")
          .eq("organization_id", profile.organization_id)
          .in("id", employeeIds)
      : { data: [], error: null };
    if (employeeResult.error) throw new Error(`تعذر تحميل أسماء الموظفين: ${employeeResult.error.message}`);
    const employeeNames = new Map((employeeResult.data || []).map((employee) => [employee.id, employee.full_name]));
    const branchNames = new Map(branches.map((branch) => [branch.id, branch.name_ar]));
    records = (recordResult.data || []).map((record) => ({
      ...record,
      employee_name: employeeNames.get(record.employee_id) || "موظف غير معروف",
      branch_name: branchNames.get(record.branch_id) || "فرع غير نشط",
      event_type: record.event_type as "CHECK_IN" | "CHECK_OUT",
    }));
  }

  return {
    employeeId: profile.id,
    employeeName: profile.full_name,
    employeeRoleCode: profile.role_code,
    employeeBranchId: profile.branch_id,
    adminDisplayName,
    canManage,
    canRegisterAttendance,
    timezone,
    today,
    selectedDate,
    branches,
    employees,
    ownRecords: ownRecordsResult.data || [],
    records,
  };
}

async function recordAttendanceEvent(
  profile: { id: string; organization_id: string },
  branchId: string,
  challengeId: string,
  eventType: AttendanceEvent
) {
  const admin = createAdminClient();
  const timezone = await getOrganizationTimezone(admin, profile.organization_id);
  const today = dateInTimezone(timezone);
  const { data: latest, error: latestError } = await admin.from("attendance_records")
    .select("event_type")
    .eq("organization_id", profile.organization_id)
    .eq("employee_id", profile.id)
    .eq("attendance_day", today)
    .order("recorded_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (latestError) throw new Error(`تعذر تحديد حالة حضورك: ${latestError.message}`);
  if (eventType === "CHECK_IN" && latest) throw new AttendanceRegistrationError("تم تسجيل الحضور لهذا اليوم بالفعل");
  if (eventType === "CHECK_OUT" && !latest) throw new AttendanceRegistrationError("يجب تسجيل الحضور أولاً قبل الانصراف");
  if (eventType === "CHECK_OUT" && latest?.event_type === "CHECK_OUT") throw new AttendanceRegistrationError("تم تسجيل الانصراف لهذا اليوم بالفعل");
  const { data, error } = await admin.from("attendance_records").insert({
    organization_id: profile.organization_id,
    branch_id: branchId,
    employee_id: profile.id,
    challenge_id: challengeId,
    event_type: eventType,
  }).select("id,event_type,recorded_at").single();

  if (error?.code === "23505") throw new AttendanceRegistrationError("تم تسجيل هذه الحركة بالفعل");
  if (error || !data) throw new Error(`تعذر تسجيل الحضور: ${error?.message || "خطأ غير معروف"}`);

  revalidatePath("/attendance");
  return data;
}

export async function registerEmployeeQrAttendance(
  employeeIdInput: string,
  eventTypeInput: string,
  options?: { bypassTargetPermission?: boolean }
) {
  try {
    const employeeId = z.string().uuid().parse(employeeIdInput);
    const eventType = AttendanceEventSchema.parse(eventTypeInput);
    const { profile } = await getAuthenticatedProfile();
    requireAttendanceRegistration(profile);

    const admin = createAdminClient();
    let employee: { id: string; organization_id: string; branch_id: string | null; full_name?: string | null } = profile;
    if (employeeId !== profile.id) {
      if (!hasPermission(profile, "attendance_manage")) {
        throw new AttendanceRegistrationError("تسجيل موظف آخر يتطلب صلاحية إدارة الحضور");
      }
      const { data: target, error: targetError } = await admin.from("profiles")
        .select("id,organization_id,branch_id,full_name,is_active,role_code,permissions_json")
        .eq("id", employeeId)
        .eq("organization_id", profile.organization_id)
        .eq("is_active", true)
        .maybeSingle();
      if (targetError || !target) throw new AttendanceRegistrationError("الموظف غير موجود أو غير نشط");
      if (!options?.bypassTargetPermission && !hasPermission(target, "attendance_register")) {
        throw new AttendanceRegistrationError("الموظف غير مخوّل بتسجيل الحضور والانصراف");
      }
      employee = target;
    }
    if (!employee.branch_id) throw new AttendanceRegistrationError("يجب ربط الموظف بفرع قبل تسجيل الحضور");

    const { data: branch, error: branchError } = await admin.from("branches")
      .select("id")
      .eq("id", employee.branch_id)
      .eq("organization_id", profile.organization_id)
      .eq("is_active", true)
      .maybeSingle();
    if (branchError || !branch) throw new AttendanceRegistrationError("فرع الموظف غير متاح لتسجيل الحضور");

    const internalToken = randomBytes(32).toString("base64url");
    const { data: challenge, error: challengeError } = await admin.from("attendance_qr_challenges").insert({
      organization_id: profile.organization_id,
      branch_id: branch.id,
      created_by: profile.id,
      token_hash: tokenDigest(internalToken),
    }).select("id").single();
    if (challengeError || !challenge) {
      throw new Error(`تعذر تجهيز حركة الحضور: ${challengeError?.message || "خطأ غير معروف"}`);
    }

    const cutoff = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    await admin.from("attendance_qr_challenges")
      .delete()
      .lt("expires_at", new Date().toISOString())
      .lt("created_at", cutoff);

    const record = await recordAttendanceEvent(employee, branch.id, challenge.id, eventType);
    return {
      success: true as const,
      data: {
        ...record,
        employee_name: employee.full_name || "الموظف",
      },
    };
  } catch (reason) {
    if (reason instanceof AttendanceRegistrationError) {
      return { success: false as const, error: reason.message };
    }
    if (reason instanceof z.ZodError) {
      return { success: false as const, error: "رمز الموظف أو نوع الحركة غير صالح" };
    }
    console.error("Employee QR attendance registration failed", reason);
    return { success: false as const, error: "تعذر تسجيل الحضور. حاول مرة أخرى أو تواصل مع المسؤول." };
  }
}

export async function registerManualAttendanceAction(params: {
  eventType: "CHECK_IN" | "CHECK_OUT";
  targetEmployeeId?: string | null;
}) {
  const { profile } = await getAuthenticatedProfile();
  const targetId = params.targetEmployeeId?.trim() || profile.id;
  const isAdminOnBehalf = targetId !== profile.id && hasPermission(profile, "attendance_manage");
  return registerEmployeeQrAttendance(targetId, params.eventType, {
    bypassTargetPermission: isAdminOnBehalf,
  });
}