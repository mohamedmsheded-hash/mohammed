"use server";

import { z } from "zod";
import { revalidatePath } from "next/cache";
import { getAuthenticatedProfile, hasPermission } from "@/lib/supabase/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { getValidationMessage, toArabicActionError, type ActionResult } from "@/lib/action-result";

const EmployeeLedgerSchema = z.object({
  employee_id: z.string().uuid("معرف الموظف غير صحيح."),
  entry_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "تاريخ الحركة غير صحيح."),
  entry_type: z.enum(["SALARY", "ADVANCE", "COMMISSION", "DEDUCTION", "SETTLEMENT"], {
    errorMap: () => ({ message: "نوع حركة حساب الموظف غير صحيح." }),
  }),
  amount: z.number().positive("المبلغ يجب أن يكون أكبر من الصفر."),
  cashbox_id: z.string().uuid().nullable().optional(),
  reference_doc_type: z.string().nullable().optional(),
  reference_doc_id: z.string().uuid().nullable().optional(),
  notes: z.string().optional(),
});

export async function recordEmployeeLedgerAction(
  input: z.input<typeof EmployeeLedgerSchema>
): Promise<ActionResult<{ id: string; new_balance: number }>> {
  const parsed = EmployeeLedgerSchema.safeParse(input);
  if (!parsed.success) {
    return {
      success: false,
      message: getValidationMessage(parsed.error.issues, "يرجى مراجعة بيانات حركة حساب الموظف."),
    };
  }
  try {
    const validated = parsed.data;
    const { supabase, profile } = await getAuthenticatedProfile();
    if (!hasPermission(profile, "finance_payment") && !hasPermission(profile, "admin_manage_users")) {
      return { success: false, message: "ليس لديك صلاحية تسجيل حركات حسابات الموظفين." };
    }
    if ((validated.entry_type === "ADVANCE" || validated.entry_type === "SETTLEMENT") && !validated.cashbox_id) {
      return { success: false, message: "يجب اختيار الخزينة أو البنك عند صرف سلفة أو تسوية مستحقات." };
    }
    if ((validated.entry_type === "ADVANCE" || validated.entry_type === "SETTLEMENT") && validated.cashbox_id) {
      const { data: box } = await supabase
        .from("cashboxes")
        .select("name_ar, current_balance")
        .eq("id", validated.cashbox_id)
        .eq("organization_id", profile.organization_id)
        .maybeSingle();
      if (!box) {
        return { success: false, message: "الخزينة أو البنك المحدد غير موجود بالمؤسسة الحالية." };
      }
      if (Number(box.current_balance || 0) < validated.amount) {
        return {
          success: false,
          message: `رصيد "${box.name_ar}" المتاح (${Number(box.current_balance || 0).toFixed(2)} ج.م.) لا يكفي لصرف مبلغ (${validated.amount.toFixed(2)} ج.م.).`,
        };
      }
    }

    const { data, error } = await supabase.rpc("rpc_record_employee_ledger", {
      p_org_id: profile.organization_id,
      p_employee_id: validated.employee_id,
      p_entry_date: validated.entry_date,
      p_entry_type: validated.entry_type,
      p_amount: validated.amount,
      p_cashbox_id: validated.cashbox_id || null,
      p_reference_doc_type: validated.reference_doc_type || null,
      p_reference_doc_id: validated.reference_doc_id || null,
      p_notes: validated.notes || null,
    });

    if (error || !data) {
      return { success: false, message: toArabicActionError(error, "تعذر تسجيل حركة حساب الموظف.") };
    }

    await supabase.from("audit_logs").insert({
      organization_id: profile.organization_id,
      user_id: profile.id,
      action: "RECORD_EMPLOYEE_LEDGER",
      entity_name: "employee_ledger_entries",
      entity_id: String((data as any).id || validated.employee_id),
      new_values: {
        employee_id: validated.employee_id,
        entry_type: validated.entry_type,
        amount: validated.amount,
        cashbox_id: validated.cashbox_id || null,
      },
    });

    revalidatePath("/users");
    revalidatePath("/finance");
    revalidatePath("/delivery");
    revalidatePath("/reports");
    revalidatePath("/activity");
    return {
      success: true,
      id: String((data as any).id || ""),
      new_balance: Number((data as any).new_balance || 0),
    };
  } catch (err) {
    return { success: false, message: toArabicActionError(err, "تعذر تسجيل حركة حساب الموظف.") };
  }
}

const UpdateEmployeeCompSchema = z.object({
  employee_id: z.string().uuid("معرف الموظف غير صحيح."),
  job_title: z.string().trim().max(120).optional(),
  base_salary: z.number().min(0, "الراتب الأساسي لا يمكن أن يكون سالباً."),
  commission_rate: z.number().min(0, "معدل العمولة لا يمكن أن يكون سالباً."),
});

export async function updateEmployeeCompensationAction(
  input: z.input<typeof UpdateEmployeeCompSchema>
): Promise<ActionResult> {
  const parsed = UpdateEmployeeCompSchema.safeParse(input);
  if (!parsed.success) {
    return {
      success: false,
      message: getValidationMessage(parsed.error.issues, "يرجى مراجعة بيانات راتب وعمولة الموظف."),
    };
  }
  try {
    const validated = parsed.data;
    const { supabase, profile } = await getAuthenticatedProfile();
    if (!hasPermission(profile, "admin_manage_users")) {
      return { success: false, message: "ليس لديك صلاحية تعديل رواتب وعمولات الموظفين." };
    }
    const adminClient = createAdminClient();
    const { error } = await adminClient
      .from("profiles")
      .update({
        job_title: validated.job_title || null,
        base_salary: validated.base_salary,
        commission_rate: validated.commission_rate,
        updated_at: new Date().toISOString(),
      })
      .eq("id", validated.employee_id)
      .eq("organization_id", profile.organization_id);

    if (error) return { success: false, message: toArabicActionError(error, "تعذر تحديث بيانات الموظف المالية.") };
    await supabase.from("audit_logs").insert({
      organization_id: profile.organization_id,
      user_id: profile.id,
      action: "UPDATE_EMPLOYEE_COMPENSATION",
      entity_name: "profiles",
      entity_id: validated.employee_id,
      new_values: {
        job_title: validated.job_title || null,
        base_salary: validated.base_salary,
        commission_rate: validated.commission_rate,
      },
    });
    revalidatePath("/users");
    revalidatePath("/delivery");
    revalidatePath("/reports");
    revalidatePath("/activity");
    return { success: true };
  } catch (err) {
    return { success: false, message: toArabicActionError(err, "تعذر تحديث بيانات الموظف المالية.") };
  }
}

const DeliveryTargetSchema = z.object({
  employee_id: z.string().uuid("يجب اختيار مندوب التوصيل."),
  period_month: z.string().regex(/^\d{4}-\d{2}$/, "صيغة الشهر غير صحيحة (YYYY-MM)."),
  target_quantity: z.number().min(0, "الكمية المستهدفة لا يمكن أن تكون سالبة."),
  unit_label: z.string().trim().min(1).default("طن / وحدة"),
  commission_per_unit: z.number().min(0, "العمولة لكل وحدة لا يمكن أن تكون سالبة."),
  bonus_amount: z.number().min(0, "المكافأة لا يمكن أن تكون سالبة.").default(0),
  notes: z.string().optional(),
});

export async function upsertDeliveryTargetAction(
  input: z.input<typeof DeliveryTargetSchema>
): Promise<ActionResult> {
  const parsed = DeliveryTargetSchema.safeParse(input);
  if (!parsed.success) {
    return {
      success: false,
      message: getValidationMessage(parsed.error.issues, "يرجى مراجعة بيانات هدف التوصيل."),
    };
  }
  try {
    const validated = parsed.data;
    const { supabase, profile } = await getAuthenticatedProfile();
    if (!hasPermission(profile, "admin_manage_users") && !hasPermission(profile, "sales_create")) {
      return { success: false, message: "ليس لديك صلاحية تحديد أهداف مناديب التوصيل." };
    }

    const { error } = await supabase.from("delivery_targets").upsert(
      {
        organization_id: profile.organization_id,
        employee_id: validated.employee_id,
        period_month: validated.period_month,
        target_quantity: validated.target_quantity,
        unit_label: validated.unit_label,
        commission_per_unit: validated.commission_per_unit,
        bonus_amount: validated.bonus_amount,
        notes: validated.notes || null,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "organization_id,employee_id,period_month" }
    );

    if (error) return { success: false, message: toArabicActionError(error, "تعذر حفظ هدف التوصيل.") };
    revalidatePath("/delivery");
    revalidatePath("/users");
    return { success: true };
  } catch (err) {
    return { success: false, message: toArabicActionError(err, "تعذر حفظ هدف التوصيل.") };
  }
}

export async function settleDeliveryTargetAction(params: {
  target_id: string;
  amount: number;
  notes?: string;
}): Promise<ActionResult> {
  try {
    const schema = z.object({
      target_id: z.string().uuid("معرف الهدف غير صحيح."),
      amount: z.number().positive("قيمة التسوية يجب أن تكون أكبر من الصفر."),
      notes: z.string().optional(),
    });
    const parsed = schema.safeParse(params);
    if (!parsed.success) {
      return { success: false, message: getValidationMessage(parsed.error.issues, "بيانات تسوية التوصيل غير صحيحة.") };
    }

    const { supabase, profile } = await getAuthenticatedProfile();
    if (!hasPermission(profile, "finance_payment") && !hasPermission(profile, "admin_manage_users")) {
      return { success: false, message: "ليس لديك صلاحية تسوية عمولات التوصيل." };
    }

    const { data: target, error: targetErr } = await supabase
      .from("delivery_targets")
      .select("*")
      .eq("id", parsed.data.target_id)
      .eq("organization_id", profile.organization_id)
      .single();

    if (targetErr || !target) return { success: false, message: "هدف التوصيل غير موجود." };
    if (target.status === "SETTLED") return { success: false, message: "تمت تسوية هذا الهدف مسبقاً." };

    const { error: ledgerErr } = await supabase.rpc("rpc_record_employee_ledger", {
      p_org_id: profile.organization_id,
      p_employee_id: target.employee_id,
      p_entry_date: new Date().toISOString().slice(0, 10),
      p_entry_type: "COMMISSION",
      p_amount: parsed.data.amount,
      p_cashbox_id: null,
      p_reference_doc_type: "DELIVERY_TARGET",
      p_reference_doc_id: target.id,
      p_notes: parsed.data.notes || `عمولة توصيل شهر ${target.period_month}`,
    });

    if (ledgerErr) return { success: false, message: toArabicActionError(ledgerErr, "تعذر ترحيل عمولة التوصيل لحساب الموظف.") };

    await supabase
      .from("delivery_targets")
      .update({
        status: "SETTLED",
        settled_amount: parsed.data.amount,
        settled_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      })
      .eq("id", target.id);

    revalidatePath("/delivery");
    revalidatePath("/users");
    revalidatePath("/reports");
    return { success: true };
  } catch (err) {
    return { success: false, message: toArabicActionError(err, "تعذر تسوية عمولة التوصيل.") };
  }
}
