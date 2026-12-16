export interface AuditFieldDisplay {
  label: string;
  value: string;
}

const actionLabels: Record<string, string> = {
  ADJUST_STOCK: "تسوية مخزون",
  TRANSFER_STOCK: "تحويل بين المخازن",
  APPROVE: "اعتماد فاتورة",
  CANCEL_DRAFT_INVOICE: "إلغاء مسودة فاتورة",
  CANCEL_GOODS_RECEIPT: "إلغاء إذن استلام",
  CANCEL_EXPENSE: "إلغاء مصروف",
  CREATE_BRANCH: "إضافة فرع",
  CREATE_CONTRACTOR: "إضافة مقاول",
  CREATE_CUSTOMER: "إضافة عميل",
  CREATE_EXPENSE: "تسجيل مصروف",
  CREATE_PAYMENT_VOUCHER: "سند صرف / استرداد مورد",
  CREATE_PRODUCT: "إضافة صنف",
  CREATE_RECEIPT_VOUCHER: "سند قبض",
  CREATE_RESERVATION: "إنشاء حجز",
  CREATE_SUPPLIER: "إضافة مورد",
  DELETE_PRODUCT: "حذف صنف",
  EXCEL_IMPORT: "استيراد بيانات Excel",
  EXPORT_FULL_BACKUP: "تصدير نسخة احتياطية",
  NEGATIVE_STOCK_OVERRIDE: "بيع مع عجز في رصيد المخزن",
  QR_SCAN_RESERVATION: "مسح رمز حجز",
  RECOMPUTE_STOCK_BALANCES: "إعادة احتساب أرصدة المخزون",
  RECORD_CONTRACTOR_SETTLEMENT: "صرف عمولة مقاول",
  RECORD_EMPLOYEE_LEDGER: "حركة حساب موظف",
  RESTORE_FULL_BACKUP: "استعادة نسخة احتياطية",
  SALES_RETURN: "مرتجع مبيعات",
  SAVE_PRODUCT_SIZE: "تحديث مقاس ورصيد صنف",
  SWITCH_TO_REAL_CATALOG: "تحديث دليل الأصناف",
  UPDATE_CONTRACTOR: "تعديل مقاول",
  UPDATE_CUSTOMER: "تعديل عميل",
  UPDATE_ORG_SETTINGS: "تحديث إعدادات الشركة",
  UPDATE_PRODUCT_PRICE: "تعديل سعر صنف",
  UPDATE_PRODUCT_TAX: "تحديث ضريبة صنف",
  UPDATE_SUPPLIER: "تعديل مورد",
};

const entityLabels: Record<string, string> = {
  audit_logs: "سجل الحركات",
  branches: "الفروع",
  contractors: "المقاولون",
  contractor_ledger_entries: "حسابات المقاولين",
  customers: "العملاء",
  employee_ledger_entries: "حسابات الموظفين",
  expenses: "المصروفات",
  goods_receipts: "أذون الاستلام",
  organizations: "الشركة",
  payments: "مدفوعات الموردين",
  products: "الأصناف",
  product_sizes: "مقاسات الأصناف",
  receipts: "سندات القبض",
  reservations: "الحجوزات",
  sales_invoices: "فواتير المبيعات",
  sales_returns: "مرتجعات المبيعات",
  stock_balances: "أرصدة المخزون",
  stock_movements: "حركات المخزون",
  suppliers: "الموردون",
};

const fieldLabels: Record<string, string> = {
  adjustment_type: "نوع التسوية",
  base_quantity: "الكمية بوحدة الأساس",
  balance_before: "الرصيد قبل",
  balance_after: "الرصيد بعد",
  source_balance_before: "رصيد المخزن المصدر قبل",
  source_balance_after: "رصيد المخزن المصدر بعد",
  target_balance_before: "رصيد مخزن الوجهة قبل",
  target_balance_after: "رصيد مخزن الوجهة بعد",
  entered_quantity: "الكمية المدخلة",
  entered_unit_id: "وحدة الإدخال",
  product_id: "الصنف",
  warehouse_id: "المخزن",
  warehouse_from: "المخزن المصدر",
  warehouse_to: "مخزن الوجهة",
  transfer_document_id: "رقم وثيقة التحويل",
  transfer_out_movement_id: "حركة خروج المخزن",
  transfer_in_movement_id: "حركة دخول المخزن",
  effective_at: "تاريخ السريان",
  inserted_rows: "السجلات المضافة",
  invoice_number: "رقم الفاتورة",
  new_price: "السعر الجديد",
  new_total: "الإجمالي الجديد",
  old_price: "السعر السابق",
  paid_amount: "المبلغ المدفوع",
  reason: "السبب",
  refund_method: "طريقة التسوية",
  return_number: "رقم المرتجع",
  skipped_existing_rows: "السجلات الموجودة مسبقًا",
  status: "الحالة",
  total_amount: "إجمالي المبلغ",
  total_refund_amount: "إجمالي المبلغ المسترد",
  vat_rate: "معدل الضريبة",
  vat_exempt: "حالة الإعفاء",
  vat_rate_override: "معدل خاص للصنف",
  product_name_snap: "الصنف",
};

const enumLabels: Record<string, string> = {
  ADD: "إضافة",
  APPROVED: "معتمدة",
  CANCELLED: "ملغاة",
  CASH: "نقدي",
  COMPLETED: "مكتملة",
  CREDIT: "آجل",
  DRAFT: "مسودة",
  SUB: "خصم",
  true: "معفى",
  false: "خاضع للضريبة",
};

export function auditActionLabel(action: string): string {
  return actionLabels[action] || "عملية مسجلة";
}

export function auditEntityLabel(entityName: string): string {
  return entityLabels[entityName] || "بيانات النظام";
}

export function auditRoleLabel(roleCode: string, roleName?: string): string {
  if (roleCode === "ADMIN") return "مالك النظام";
  if (roleCode === "CASHIER") return "كاشير";
  return roleName?.trim() || "موظف";
}

export function auditSummary(
  action: string,
  entityName: string,
  changes: Record<string, unknown>,
  oldValues?: Record<string, unknown>
): string {
  const entity = auditEntityLabel(entityName);
  const summaryChanges = { ...(oldValues || {}), ...changes };
  const invoiceNumber = typeof summaryChanges.invoice_number === "string"
    ? summaryChanges.invoice_number
    : typeof summaryChanges.original_invoice_number === "string"
      ? summaryChanges.original_invoice_number
      : "";
  const returnNumber = typeof summaryChanges.return_number === "string" ? summaryChanges.return_number : "";
  const receiptNumber = typeof summaryChanges.receipt_number === "string" ? summaryChanges.receipt_number : "";
  const reason = typeof summaryChanges.reason === "string" && summaryChanges.reason.trim() ? summaryChanges.reason.trim() : "لم يذكر سبب";

  if (action === "CANCEL_DRAFT_INVOICE") {
    return `تم إلغاء مسودة الفاتورة ${invoiceNumber}. السبب: ${reason}.`;
  }
  if (action === "CANCEL_GOODS_RECEIPT") {
    return `تم إلغاء إذن الاستلام ${receiptNumber || "-"} عكسياً. السبب: ${reason}.`;
  }
  if (action === "SALES_RETURN") {
    return `تم تسجيل المرتجع ${returnNumber} عن الفاتورة ${invoiceNumber}.`;
  }
  if (action === "APPROVE") {
    return `تم اعتماد فاتورة مبيعات ${invoiceNumber}.`;
  }
  if (action === "CREATE_RESERVATION") {
    const reservationNumber = typeof changes.reservation_number === "string" ? changes.reservation_number : "";
    return `تم إنشاء الحجز ${reservationNumber}.`;
  }
  if (action === "ADJUST_STOCK") {
    return `تم تسجيل تسوية مخزون في ${entity}. السبب: ${reason}.`;
  }
  if (action === "TRANSFER_STOCK") {
    return `تم تحويل مخزون بين المخازن. السبب: ${reason}.`;
  }
  if (action === "UPDATE_PRODUCT_TAX") {
    const productName = typeof changes.product_name_snap === "string" ? changes.product_name_snap : "الصنف";
    return `تم تحديث إعدادات ضريبة ${productName}.`;
  }
  return `تم تسجيل ${auditActionLabel(action)} على ${entity}.`;
}

export function auditFieldDisplays(values: Record<string, unknown> | undefined): AuditFieldDisplay[] {
  if (!values) return [];

  return Object.entries(values).flatMap(([key, value]) => {
    const label = fieldLabels[key];
    if (!label || value === null || typeof value === "object") return [];
    const displayedValue = typeof value === "boolean"
      ? value ? "معفى" : "خاضع للضريبة"
      : typeof value === "string" ? enumLabels[value] || value : String(value);
    return [{ label, value: displayedValue }];
  });
}