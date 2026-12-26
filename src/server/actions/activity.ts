"use server";

import { getAuthenticatedProfile, hasPermission } from "@/lib/supabase/auth";
import { auditActionLabel, auditEntityLabel, auditRoleLabel, auditSummary } from "@/lib/audit-display";
import { formatEmployeeDisplayName } from "@/lib/arabic";

export interface ActivityLogPageRow {
  id: string;
  created_at: string;
  user_name: string;
  user_role: string;
  ip_address: string;
  action: string;
  action_label_ar: string;
  entity_name: string;
  summary: string;
  old_values?: Record<string, unknown>;
  new_values: Record<string, unknown>;
}

export interface ActivityCounters {
  total: number;
  approved: number;
  priceChanges: number;
  transfers: number;
  returns: number;
}

export type ActivityLogsResponse =
  | {
      success: true;
      rows: ActivityLogPageRow[];
      filteredTotal: number;
      counters: ActivityCounters;
    }
  | {
      success: false;
      error: string;
    };

/**
 * Strips giant inline base64 blobs (such as 558KB company logos stored inside historical
 * audit_logs snapshots) so the activity log page renders in under a second instead of 30s.
 */
function sanitizeAuditJson(
  value: unknown,
  lookups: {
    products: Map<string, string>;
    warehouses: Map<string, string>;
    units: Map<string, string>;
  },
  depth = 0
): unknown {
  if (depth > 4) return undefined;
  if (value === null || value === undefined) return value;
  if (typeof value === "string") {
    if (value.startsWith("data:image/") && value.length > 200) {
      return "[صورة شعار]";
    }
    if (value.length > 2000) {
      return `${value.slice(0, 200)}…`;
    }
    return value;
  }
  if (typeof value === "number" || typeof value === "boolean") return value;
  if (Array.isArray(value)) {
    return value.slice(0, 25).map((item) => sanitizeAuditJson(item, lookups, depth + 1));
  }
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (k === "logo_data_url" && typeof v === "string" && v.length > 100) {
        out[k] = "[شعار الشركة]";
        continue;
      }
      if (k === "product_id" && typeof v === "string") {
        out[k] = lookups.products.get(v) || v;
        continue;
      }
      if ((k === "warehouse_id" || k === "warehouse_from" || k === "warehouse_to") && typeof v === "string") {
        out[k] = lookups.warehouses.get(v) || v;
        continue;
      }
      if (k === "entered_unit_id" && typeof v === "string") {
        out[k] = lookups.units.get(v) || v;
        continue;
      }
      const cleaned = sanitizeAuditJson(v, lookups, depth + 1);
      if (cleaned !== undefined) out[k] = cleaned;
    }
    return out;
  }
  return value;
}

export async function getActivityLogsPageAction(params?: {
  page?: number;
  pageSize?: number;
  actionFilter?: string;
}): Promise<ActivityLogsResponse> {
  try {
    const { supabase, profile } = await getAuthenticatedProfile();
    if (
      profile.role_code !== "ADMIN" &&
      profile.permissions_json.page_activity_view !== true &&
      !hasPermission(profile, "admin_system_settings")
    ) {
      return { success: false, error: "ليس لديك صلاحية عرض سجل الحركات والتغييرات." };
    }

    const page = Math.max(1, Math.trunc(params?.page || 1));
    const pageSize = Math.min(100, Math.max(10, Math.trunc(params?.pageSize || 25)));
    const actionFilter = String(params?.actionFilter || "ALL").trim();
    const from = (page - 1) * pageSize;
    const to = from + pageSize - 1;
    const orgId = profile.organization_id;

    let pageQuery = supabase
      .from("audit_logs")
      .select("id,created_at,user_id,ip_address,action,entity_name,old_values,new_values", { count: "exact" })
      .eq("organization_id", orgId)
      .order("created_at", { ascending: false })
      .range(from, to);

    if (actionFilter && actionFilter !== "ALL") {
      pageQuery = pageQuery.eq("action", actionFilter);
    }

    const [
      pageResult,
      actionCountsResult,
      profilesResult,
      rolesResult,
      productsResult,
      warehousesResult,
      unitsResult,
      orgResult,
    ] = await Promise.all([
      pageQuery,
      // Lightweight action-only scan (no giant JSONB blobs) for accurate counters.
      supabase
        .from("audit_logs")
        .select("action")
        .eq("organization_id", orgId)
        .limit(5000),
      supabase
        .from("profiles")
        .select("id,full_name,role_code,job_title")
        .eq("organization_id", orgId),
      supabase
        .from("roles")
        .select("code,name_ar")
        .eq("organization_id", orgId),
      supabase
        .from("products")
        .select("id,name_ar")
        .eq("organization_id", orgId),
      supabase
        .from("warehouses")
        .select("id,name_ar")
        .eq("organization_id", orgId),
      supabase.from("units").select("id,name_ar"),
      supabase
        .from("organizations")
        .select("settings")
        .eq("id", orgId)
        .maybeSingle(),
    ]);

    if (pageResult.error) {
      return { success: false, error: "تعذر تحميل سجل الحركات. تحقق من الاتصال ثم أعد المحاولة." };
    }

    const counters: ActivityCounters = {
      total: 0,
      approved: 0,
      priceChanges: 0,
      transfers: 0,
      returns: 0,
    };
    for (const row of actionCountsResult.data || []) {
      counters.total += 1;
      if (row.action === "APPROVE") counters.approved += 1;
      else if (row.action === "PRICE_CHANGE") counters.priceChanges += 1;
      else if (row.action === "TRANSFER_STOCK") counters.transfers += 1;
      else if (row.action === "SALES_RETURN") counters.returns += 1;
    }

    const users = new Map((profilesResult.data || []).map((item) => [item.id, item]));
    const roleNames = new Map((rolesResult.data || []).map((item) => [item.code, item.name_ar || item.code]));
    const adminDisplayName = String((orgResult.data?.settings as any)?.system_admin_name || "");
    const lookups = {
      products: new Map((productsResult.data || []).map((item) => [item.id, item.name_ar])),
      warehouses: new Map((warehousesResult.data || []).map((item) => [item.id, item.name_ar])),
      units: new Map((unitsResult.data || []).map((item) => [item.id, item.name_ar])),
    };

    const rows: ActivityLogPageRow[] = (pageResult.data || []).map((log) => {
      const actor = users.get(log.user_id);
      const displayActor = formatEmployeeDisplayName({
        fullName: actor?.full_name,
        roleCode: actor?.role_code,
        jobTitle: actor?.job_title,
        fallbackArabicName: adminDisplayName,
      });
      const newValues = (sanitizeAuditJson(log.new_values || {}, lookups) || {}) as Record<string, unknown>;
      const oldValues = log.old_values
        ? ((sanitizeAuditJson(log.old_values, lookups) || undefined) as Record<string, unknown> | undefined)
        : undefined;
      return {
        id: log.id,
        created_at: new Date(log.created_at).toLocaleString("ar-EG-u-nu-latn"),
        user_name: displayActor.primary,
        user_role: auditRoleLabel(actor?.role_code || "", roleNames.get(actor?.role_code || "")),
        ip_address: log.ip_address || "-",
        action: log.action,
        action_label_ar: auditActionLabel(log.action),
        entity_name: auditEntityLabel(log.entity_name),
        summary: auditSummary(log.action, log.entity_name, newValues, oldValues),
        old_values: oldValues,
        new_values: newValues,
      };
    });

    return {
      success: true,
      rows,
      filteredTotal: pageResult.count ?? rows.length,
      counters,
    };
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error && /[\u0600-\u06FF]/.test(err.message)
        ? err.message
        : "تعذر تحميل سجل الحركات. تحقق من الاتصال ثم أعد المحاولة.",
    };
  }
}
