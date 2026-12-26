"use server";

import { z } from "zod";
import { getAuthenticatedProfile, hasPermission } from "@/lib/supabase/auth";
import { getValidationMessage, toArabicActionError, type ActionResult } from "@/lib/action-result";
import { EgyptianPhoneSchema, OptionalEgyptianPhoneSchema } from "@/lib/validation";
import { validateEntityNameGuard } from "@/lib/product-guards";
import { revalidatePath } from "next/cache";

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
