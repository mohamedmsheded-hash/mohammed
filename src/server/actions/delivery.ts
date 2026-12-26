"use server";

import { z } from "zod";
import { getAuthenticatedProfile, hasPermission } from "@/lib/supabase/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { formatEmployeeDisplayName } from "@/lib/arabic";
import { getValidationMessage, toArabicActionError, type ActionResult } from "@/lib/action-result";
import { EgyptianPhoneSchema, OptionalEgyptianPhoneSchema } from "@/lib/validation";
import { validateEntityNameGuard } from "@/lib/product-guards";
import { revalidatePath } from "next/cache";

const ROLE_LABELS_AR: Record<string, string> = {
  ADMIN: "مالك النظام",
  CASHIER: "مسؤول مبيعات",
  WAREHOUSE_KEEPER: "أمين مخزن",
  ACCOUNTANT: "محاسب",
  DELIVERY: "مندوب توصيل",
};

export interface DeliveryOrderWorkspaceRow {
  id: string;
  delivery_number: string;
  invoice_number: string;
  customer_name: string;
  destination_address: string;
  recipient_phone: string;
  driver_name: string;
  driver_phone: string;
  vehicle_plate: string;
  vehicle_model: string;
  max_payload_tons: number;
  total_weight_tons: number;
  items_summary: string;
  status: "PREPARING" | "DISPATCHED" | "DELIVERED" | "CANCELLED";
  dispatched_at?: string | null;
  delivered_at?: string | null;
  proof_of_delivery_url?: string | null;
  notes?: string | null;
}

export interface DeliveryInvoiceLineOption {
  id: string;
  product_name_snap: string;
  entered_quantity: number;
  entered_unit_id: string;
}

export interface DeliveryWorkspacePayload {
  deliveries: DeliveryOrderWorkspaceRow[];
  assignedInvoices: Array<{
    id: string;
    invoice_number: string;
    invoice_date: string;
    customer_name_snap: string;
    delivered_by_name_snap: string;
    total_tons: number;
    lines: DeliveryInvoiceLineOption[];
  }>;
  invoices: Array<{
    id: string;
    invoice_number: string;
    customer_name_snap: string;
    lines?: DeliveryInvoiceLineOption[];
  }>;
  vehicles: Array<{ id: string; plate_number: string; model: string }>;
  drivers: Array<{ id: string; name_ar: string }>;
  staffMembers: Array<{ id: string; full_name: string; role_code: string; role_label_ar: string }>;
  deliveryTargets: any[];
  deliveredByEmp: Record<string, { invoicesCount: number; totalQty: number; totalTons: number }>;
}

const PeriodMonthSchema = z.string().regex(/^\d{4}-\d{2}$/);

export async function getDeliveryWorkspaceAction(
  periodMonth?: string
): Promise<ActionResult<{ data: DeliveryWorkspacePayload }>> {
  try {
    const { supabase, profile } = await getAuthenticatedProfile();
    if (
      !hasPermission(profile, "page_delivery_view") &&
      !hasPermission(profile, "inventory_dispatch") &&
      !hasPermission(profile, "sales_create") &&
      !hasPermission(profile, "admin_manage_users")
    ) {
      return { success: false, message: "ليس لديك صلاحية عرض شاشة التوصيل والأسطول." };
    }

    const activeMonth = PeriodMonthSchema.safeParse(periodMonth).success
      ? String(periodMonth)
      : new Date().toISOString().slice(0, 7);
    const orgId = profile.organization_id;
    const admin = createAdminClient();

    const [
      deliveryResult,
      invoiceListResult,
      repInvoicesResult,
      vehicleResult,
      driverResult,
      staffResult,
      targetsResult,
      orgResult,
    ] = await Promise.all([
      supabase
        .from("delivery_orders")
        .select("id,delivery_number,destination_address,recipient_phone,status,dispatched_at,delivered_at,proof_of_delivery_url,notes,invoice:sales_invoices(invoice_number,customer_name_snap),vehicle:vehicles(plate_number,model,max_payload_tons),driver:drivers(name_ar,phone),lines:delivery_order_lines(quantity_to_deliver,unit:units(name_ar),product:products(name_ar))")
        .eq("organization_id", orgId)
        .order("created_at", { ascending: false })
        .limit(100),
      supabase
        .from("sales_invoices")
        .select("id,invoice_number,customer_name_snap")
        .eq("organization_id", orgId)
        .eq("status", "APPROVED")
        .order("invoice_date", { ascending: false })
        .limit(150),
      supabase
        .from("sales_invoices")
        .select("id,invoice_number,invoice_date,customer_name_snap,delivered_by_id,delivered_by_name_snap,lines:sales_invoice_lines(id,product_name_snap,entered_quantity,entered_unit_id,base_quantity,weight_kg)")
        .eq("organization_id", orgId)
        .eq("status", "APPROVED")
        .or("delivered_by_id.not.is.null,delivered_by_name_snap.not.is.null")
        .order("invoice_date", { ascending: false })
        .limit(200),
      supabase
        .from("vehicles")
        .select("id,plate_number,model")
        .eq("organization_id", orgId)
        .eq("is_active", true)
        .order("plate_number"),
      supabase
        .from("drivers")
        .select("id,name_ar")
        .eq("organization_id", orgId)
        .eq("is_active", true)
        .order("name_ar"),
      // Use service-role strictly scoped to orgId with minimal display columns so we never
      // hit HTTP 403 on the server-only public.roles table or leak other orgs/private fields.
      admin
        .from("profiles")
        .select("id,full_name,role_code,job_title")
        .eq("organization_id", orgId)
        .eq("is_active", true)
        .order("full_name"),
      supabase
        .from("delivery_targets")
        .select("id,employee_id,period_month,target_quantity,unit_label,commission_per_unit,bonus_amount,status,settled_amount,notes,created_at")
        .eq("organization_id", orgId)
        .eq("period_month", activeMonth)
        .order("created_at", { ascending: false }),
      supabase
        .from("organizations")
        .select("system_admin_name:settings->>system_admin_name")
        .eq("id", orgId)
        .maybeSingle(),
    ]);

    const firstError =
      deliveryResult.error ||
      invoiceListResult.error ||
      repInvoicesResult.error ||
      vehicleResult.error ||
      driverResult.error ||
      staffResult.error ||
      targetsResult.error;
    if (firstError) {
      return { success: false, message: toArabicActionError(firstError, "تعذر تحميل بيانات التوصيل.") };
    }

    const adminDisplayName = String((orgResult.data as any)?.system_admin_name || "");
    const staffRows = (staffResult.data || []) as Array<{
      id: string;
      full_name: string;
      role_code: string | null;
      job_title: string | null;
    }>;
    const staffById = new Map(staffRows.map((row) => [row.id, row]));

    const resolveStaffLabel = (params: {
      employeeId?: string | null;
      rawName?: string | null;
      fallbackRoleCode?: string | null;
    }) => {
      const emp = params.employeeId ? staffById.get(params.employeeId) : undefined;
      return formatEmployeeDisplayName({
        fullName: emp?.full_name || params.rawName || "",
        roleCode: emp?.role_code || params.fallbackRoleCode || "DELIVERY",
        jobTitle: emp?.job_title,
        fallbackArabicName: adminDisplayName,
      }).primary;
    };

    const deliveries: DeliveryOrderWorkspaceRow[] = (deliveryResult.data || []).map((d: any) => ({
      id: d.id,
      delivery_number: d.delivery_number,
      invoice_number: d.invoice?.invoice_number || "-",
      customer_name: d.invoice?.customer_name_snap || "عميل",
      destination_address: d.destination_address,
      recipient_phone: d.recipient_phone || "",
      driver_name: d.driver?.name_ar || "-",
      driver_phone: d.driver?.phone || "",
      vehicle_plate: d.vehicle?.plate_number || "-",
      vehicle_model: d.vehicle?.model || "-",
      max_payload_tons: Number(d.vehicle?.max_payload_tons || 0),
      total_weight_tons: (d.lines || []).reduce((sum: number, line: any) => {
        const quantity = Number(line.quantity_to_deliver || 0);
        const unitName = String(line.unit?.name_ar || "");
        if (unitName.includes("شيكارة")) return sum + quantity * 0.05;
        if (unitName.includes("كيلوجرام") || unitName.includes("كجم") || unitName.includes("kg")) return sum + quantity / 1000;
        return sum + quantity;
      }, 0),
      items_summary: (d.lines || []).map((line: any) => line.product?.name_ar).filter(Boolean).join("، ") || "-",
      status: d.status,
      dispatched_at: d.dispatched_at,
      delivered_at: d.delivered_at,
      proof_of_delivery_url: d.proof_of_delivery_url,
      notes: d.notes,
    }));

    const deliveredInvoiceNumbers = new Set(deliveries.map((d) => d.invoice_number).filter((n) => n && n !== "-"));
    const repInvoices = (repInvoicesResult.data || []) as any[];
    const repLinesByInvoiceId = new Map<string, DeliveryInvoiceLineOption[]>();

    const assignedInvoices = repInvoices
      .filter((inv) => !deliveredInvoiceNumbers.has(inv.invoice_number))
      .map((inv) => {
        const lines: DeliveryInvoiceLineOption[] = (inv.lines || []).map((line: any) => ({
          id: line.id,
          product_name_snap: line.product_name_snap,
          entered_quantity: Number(line.entered_quantity || 0),
          entered_unit_id: line.entered_unit_id,
        }));
        repLinesByInvoiceId.set(inv.id, lines);
        return {
          id: inv.id,
          invoice_number: inv.invoice_number,
          invoice_date: inv.invoice_date,
          customer_name_snap: inv.customer_name_snap || "عميل",
          delivered_by_name_snap: resolveStaffLabel({
            employeeId: inv.delivered_by_id,
            rawName: inv.delivered_by_name_snap,
            fallbackRoleCode: "DELIVERY",
          }),
          total_tons: Number(((inv.lines || []).reduce((sum: number, l: any) => {
            const wtKg = Number(l.weight_kg || 0);
            return sum + (wtKg > 0 ? wtKg / 1000 : Number(l.base_quantity || l.entered_quantity || 0));
          }, 0)).toFixed(3)),
          lines,
        };
      });

    const deliveredByEmp: Record<string, { invoicesCount: number; totalQty: number; totalTons: number }> = {};
    for (const inv of repInvoices) {
      const empId = inv.delivered_by_id as string | null;
      if (!empId) continue;
      if (!String(inv.invoice_date || "").startsWith(activeMonth)) continue;
      if (!deliveredByEmp[empId]) deliveredByEmp[empId] = { invoicesCount: 0, totalQty: 0, totalTons: 0 };
      deliveredByEmp[empId].invoicesCount += 1;
      for (const l of inv.lines || []) {
        const qty = Number(l.entered_quantity ?? l.base_quantity ?? 0);
        const wtKg = Number(l.weight_kg || 0);
        deliveredByEmp[empId].totalQty += qty;
        deliveredByEmp[empId].totalTons += wtKg > 0 ? wtKg / 1000 : Number(l.base_quantity || 0);
      }
    }

    const invoices = (invoiceListResult.data || []).map((inv: any) => ({
      id: inv.id,
      invoice_number: inv.invoice_number,
      customer_name_snap: inv.customer_name_snap || "عميل",
      lines: repLinesByInvoiceId.get(inv.id),
    }));

    const staffMembers = staffRows.map((p) => {
      const roleCode = String(p.role_code || "");
      return {
        id: p.id,
        full_name: formatEmployeeDisplayName({
          fullName: p.full_name,
          roleCode,
          jobTitle: p.job_title,
          fallbackArabicName: adminDisplayName,
        }).primary,
        role_code: roleCode,
        role_label_ar: ROLE_LABELS_AR[roleCode] || "موظف",
      };
    });

    return {
      success: true,
      data: {
        deliveries,
        assignedInvoices,
        invoices,
        vehicles: vehicleResult.data || [],
        drivers: driverResult.data || [],
        staffMembers,
        deliveryTargets: targetsResult.data || [],
        deliveredByEmp,
      },
    };
  } catch (err) {
    return { success: false, message: toArabicActionError(err, "تعذر تحميل بيانات التوصيل.") };
  }
}

export async function getDeliveryInvoiceLinesAction(
  invoiceId: string
): Promise<ActionResult<{ lines: DeliveryInvoiceLineOption[] }>> {
  const parsed = z.string().uuid("معرف الفاتورة غير صحيح.").safeParse(invoiceId);
  if (!parsed.success) {
    return { success: false, message: "معرف الفاتورة غير صحيح." };
  }
  try {
    const { supabase, profile } = await getAuthenticatedProfile();
    if (
      !hasPermission(profile, "page_delivery_view") &&
      !hasPermission(profile, "inventory_dispatch") &&
      !hasPermission(profile, "sales_create")
    ) {
      return { success: false, message: "ليس لديك صلاحية عرض بنود الفاتورة." };
    }
    const { data, error } = await supabase
      .from("sales_invoices")
      .select("id,lines:sales_invoice_lines(id,product_name_snap,entered_quantity,entered_unit_id)")
      .eq("organization_id", profile.organization_id)
      .eq("id", parsed.data)
      .maybeSingle();
    if (error || !data) {
      return { success: false, message: toArabicActionError(error, "تعذر تحميل بنود الفاتورة.") };
    }
    return {
      success: true,
      lines: ((data as any).lines || []).map((line: any) => ({
        id: line.id,
        product_name_snap: line.product_name_snap,
        entered_quantity: Number(line.entered_quantity || 0),
        entered_unit_id: line.entered_unit_id,
      })),
    };
  } catch (err) {
    return { success: false, message: toArabicActionError(err, "تعذر تحميل بنود الفاتورة.") };
  }
}

const DeliveryLineSchema = z.object({
  sales_invoice_line_id: z.string().uuid("معرف بند الفاتورة غير صحيح."),
  quantity_to_deliver: z.number().positive("كمية التوصيل يجب أن تكون أكبر من صفر."),
});

const CreateDeliveryOrderSchema = z.object({
  sales_invoice_id: z.string().uuid("يرجى اختيار فاتورة مبيعات معتمدة."),
  vehicle_id: z.string({ required_error: "يجب اختيار الشاحنة والمركبة.", invalid_type_error: "يجب اختيار الشاحنة والمركبة." }).uuid("يجب اختيار الشاحنة والمركبة."),
  driver_id: z.string({ required_error: "يجب اختيار السائق المعتمد.", invalid_type_error: "يجب اختيار السائق المعتمد." }).uuid("يجب اختيار السائق المعتمد."),
  destination_address: z.string().trim().min(3, "عنوان الموقع ووجهة التسليم مطلوبان (3 أحرف على الأقل)."),
  recipient_phone: OptionalEgyptianPhoneSchema,
  notes: z.string().optional().nullable(),
  lines: z.array(DeliveryLineSchema).min(1, "يجب تحديد بند واحد على الأقل للتوصيل."),
});

export type CreateDeliveryOrderInput = z.input<typeof CreateDeliveryOrderSchema>;

export async function createDeliveryOrder(
  input: CreateDeliveryOrderInput
): Promise<ActionResult<{ data: unknown }>> {
  const parsed = CreateDeliveryOrderSchema.safeParse(input);
  if (!parsed.success) {
    return {
      success: false,
      message: getValidationMessage(parsed.error.issues, "يرجى استكمال بيانات أمر التوصيل (الفاتورة، الشاحنة، السائق، العنوان)."),
    };
  }
  try {
    const validated = parsed.data;
    const { supabase, profile } = await getAuthenticatedProfile();
    if (!hasPermission(profile, "page_delivery_view") && !hasPermission(profile, "inventory_dispatch") && !hasPermission(profile, "sales_create")) {
      return { success: false, message: "ليس لديك صلاحية إنشاء أوامر التوصيل." };
    }

    const { data, error } = await supabase.rpc("rpc_create_delivery_order", {
      p_invoice_id: validated.sales_invoice_id,
      p_vehicle_id: validated.vehicle_id,
      p_driver_id: validated.driver_id,
      p_destination_address: validated.destination_address,
      p_recipient_phone: validated.recipient_phone || null,
      p_notes: validated.notes || null,
      p_lines: validated.lines,
    });

    if (error || !data) {
      return { success: false, message: toArabicActionError(error, "تعذر إنشاء أمر التوصيل. تحقق من البيانات وحاول مرة أخرى.") };
    }

    revalidatePath("/delivery");
    return { success: true, data, message: "تم إنشاء أمر التوصيل بنجاح." };
  } catch (err) {
    return { success: false, message: toArabicActionError(err, "تعذر إنشاء أمر التوصيل.") };
  }
}

const UpdateDeliveryStatusSchema = z.object({
  delivery_id: z.string().uuid("معرف أمر التوصيل غير صحيح."),
  status: z.enum(["DISPATCHED", "DELIVERED", "CANCELLED"]),
  notes: z.string().optional().nullable(),
});

export type UpdateDeliveryStatusInput = z.input<typeof UpdateDeliveryStatusSchema>;

export async function updateDeliveryStatus(
  input: UpdateDeliveryStatusInput
): Promise<ActionResult<{ data: unknown }>> {
  const parsed = UpdateDeliveryStatusSchema.safeParse(input);
  if (!parsed.success) {
    return {
      success: false,
      message: getValidationMessage(parsed.error.issues, "بيانات تحديث حالة التوصيل غير صحيحة."),
    };
  }
  try {
    const validated = parsed.data;
    const { supabase } = await getAuthenticatedProfile();

    const { data, error } = await supabase.rpc("rpc_update_delivery_status", {
      p_delivery_id: validated.delivery_id,
      p_new_status: validated.status,
      p_proof_of_delivery_url: null,
      p_notes: validated.notes || null,
    });

    if (error) {
      return { success: false, message: toArabicActionError(error, "تعذر تحديث حالة أمر التوصيل.") };
    }

    revalidatePath("/delivery");
    return { success: true, data, message: "تم تحديث حالة أمر التوصيل بنجاح." };
  } catch (err) {
    return { success: false, message: toArabicActionError(err, "تعذر تحديث حالة أمر التوصيل.") };
  }
}

const SaveDriverSchema = z.object({
  name_ar: z.string().trim().min(2, "اسم السائق مطلوب (حرفان على الأقل)."),
  phone: EgyptianPhoneSchema,
  license_number: z.string().trim().optional().nullable(),
});

export async function createDriverAction(
  input: z.input<typeof SaveDriverSchema>
): Promise<ActionResult<{ driver: { id: string; name_ar: string; phone: string } }>> {
  const parsed = SaveDriverSchema.safeParse(input);
  if (!parsed.success) {
    return { success: false, message: getValidationMessage(parsed.error.issues, "بيانات السائق غير صحيحة.") };
  }
  const guardErr = validateEntityNameGuard(parsed.data.name_ar, "سائق");
  if (guardErr) return { success: false, message: guardErr };
  try {
    const { supabase, profile } = await getAuthenticatedProfile();
    if (!hasPermission(profile, "page_delivery_view") && !hasPermission(profile, "admin_system_settings") && !hasPermission(profile, "inventory_dispatch")) {
      return { success: false, message: "ليس لديك صلاحية إضافة سائقين." };
    }
    const { data, error } = await supabase
      .from("drivers")
      .insert({
        organization_id: profile.organization_id,
        name_ar: parsed.data.name_ar,
        phone: parsed.data.phone,
        license_number: parsed.data.license_number || null,
        is_active: true,
      })
      .select("id, name_ar, phone")
      .single();

    if (error || !data) {
      return { success: false, message: toArabicActionError(error, "تعذر حفظ بيانات السائق.") };
    }

    revalidatePath("/delivery");
    return { success: true, driver: data, message: `تمت إضافة السائق «${data.name_ar}» بنجاح.` };
  } catch (err) {
    return { success: false, message: toArabicActionError(err, "تعذر حفظ بيانات السائق.") };
  }
}

const SaveVehicleSchema = z.object({
  plate_number: z.string().trim().min(2, "رقم لوحة الشاحنة مطلوب."),
  model: z.string().trim().min(2, "نوع / موديل المركبة مطلوب."),
  max_payload_tons: z.number().positive("الحمولة القصوى يجب أن تكون أكبر من الصفر.").default(10),
});

export async function createVehicleAction(
  input: z.input<typeof SaveVehicleSchema>
): Promise<ActionResult<{ vehicle: { id: string; plate_number: string; model: string; max_payload_tons: number } }>> {
  const parsed = SaveVehicleSchema.safeParse(input);
  if (!parsed.success) {
    return { success: false, message: getValidationMessage(parsed.error.issues, "بيانات الشاحنة غير صحيحة.") };
  }
  try {
    const { supabase, profile } = await getAuthenticatedProfile();
    if (!hasPermission(profile, "page_delivery_view") && !hasPermission(profile, "admin_system_settings") && !hasPermission(profile, "inventory_dispatch")) {
      return { success: false, message: "ليس لديك صلاحية إضافة شاحنات." };
    }
    const { data, error } = await supabase
      .from("vehicles")
      .insert({
        organization_id: profile.organization_id,
        plate_number: parsed.data.plate_number,
        model: parsed.data.model,
        max_payload_tons: parsed.data.max_payload_tons,
        is_active: true,
      })
      .select("id, plate_number, model, max_payload_tons")
      .single();

    if (error || !data) {
      return { success: false, message: toArabicActionError(error, "تعذر حفظ بيانات الشاحنة.") };
    }

    revalidatePath("/delivery");
    return { success: true, vehicle: data, message: `تمت إضافة الشاحنة «${data.plate_number}» بنجاح.` };
  } catch (err) {
    return { success: false, message: toArabicActionError(err, "تعذر حفظ بيانات الشاحنة.") };
  }
}
