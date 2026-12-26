export interface ArabicPluralForms {
  zero?: string;
  one: string;
  two: string;
  few: string;
  many: string;
}

/**
 * Formats an integer count with the proper Arabic noun form:
 * 0 -> zero (or "لا توجد/0 many"), 1 -> one, 2 -> two, 3-10 -> few, 11+ -> many.
 * Uses Latin digits consistent with the rest of the ERP (ar-EG-u-nu-latn).
 */
export function formatArabicCount(count: number, forms: ArabicPluralForms, includeNumberForOneTwo = false): string {
  const n = Math.trunc(Number(count) || 0);
  const abs = Math.abs(n);
  const mod100 = abs % 100;

  if (n === 0) {
    return forms.zero ?? `0 ${forms.many}`;
  }
  if (abs === 1) {
    return includeNumberForOneTwo ? `${n} ${forms.one}` : forms.one;
  }
  if (abs === 2) {
    return includeNumberForOneTwo ? `${n} ${forms.two}` : forms.two;
  }
  if (mod100 >= 3 && mod100 <= 10) {
    return `${n} ${forms.few}`;
  }
  return `${n} ${forms.many}`;
}

export const ARABIC_PLURALS = {
  branch: { one: "فرع واحد", two: "فرعان", few: "فروع", many: "فرعاً", zero: "لا توجد فروع" } satisfies ArabicPluralForms,
  branchShort: { one: "فرع", two: "فرعان", few: "فروع", many: "فرع", zero: "0 فرع" } satisfies ArabicPluralForms,
  reservation: { one: "حجز واحد", two: "حجزان", few: "حجوزات", many: "حجزاً", zero: "0 حجوزات" } satisfies ArabicPluralForms,
  reservationShort: { one: "حجز", two: "حجزان", few: "حجوزات", many: "حجز", zero: "0 حجوزات" } satisfies ArabicPluralForms,
  alert: { one: "تنبيه واحد", two: "تنبيهان", few: "تنبيهات", many: "تنبيهاً", zero: "0 تنبيهات" } satisfies ArabicPluralForms,
  alertShort: { one: "تنبيه", two: "تنبيهان", few: "تنبيهات", many: "تنبيه", zero: "0 تنبيهات" } satisfies ArabicPluralForms,
  invoice: { one: "فاتورة واحدة", two: "فاتورتان", few: "فواتير", many: "فاتورة", zero: "0 فواتير" } satisfies ArabicPluralForms,
  voucher: { one: "سند واحد", two: "سندان", few: "سندات", many: "سنداً", zero: "0 سندات" } satisfies ArabicPluralForms,
  product: { one: "صنف واحد", two: "صنفان", few: "أصناف", many: "صنفاً", zero: "0 أصناف" } satisfies ArabicPluralForms,
  quote: { one: "عرض واحد", two: "عرضان", few: "عروض", many: "عرضاً", zero: "0 عروض" } satisfies ArabicPluralForms,
  movement: { one: "حركة واحدة", two: "حركتان", few: "حركات", many: "حركة", zero: "0 حركات" } satisfies ArabicPluralForms,
  receipt: { one: "إذن استلام واحد", two: "إذنا استلام", few: "أذون استلام", many: "إذن استلام", zero: "0 أذون استلام" } satisfies ArabicPluralForms,
  customer: { one: "عميل واحد", two: "عميلان", few: "عملاء", many: "عميلاً", zero: "0 عملاء" } satisfies ArabicPluralForms,
  row: { one: "صف واحد", two: "صفان", few: "صفوف", many: "صفاً", zero: "0 صفوف" } satisfies ArabicPluralForms,
  record: { one: "سجل واحد", two: "سجلان", few: "سجلات", many: "سجلاً", zero: "0 سجلات" } satisfies ArabicPluralForms,
  subAccount: { one: "عميل فرعي", two: "عميلان فرعيان", few: "عملاء فرعيين", many: "عميلاً فرعياً", zero: "0 فرعي" } satisfies ArabicPluralForms,
  transfer: { one: "تحويل واحد", two: "تحويلان", few: "تحويلات", many: "تحويلاً", zero: "0 تحويلات" } satisfies ArabicPluralForms,
  document: { one: "مستند واحد", two: "مستندان", few: "مستندات", many: "مستنداً", zero: "0 مستندات" } satisfies ArabicPluralForms,
  deliveryOrder: { one: "أمر توصيل واحد", two: "أمرا توصيل", few: "أوامر توصيل", many: "أمر توصيل", zero: "0 أوامر توصيل" } satisfies ArabicPluralForms,
  warehouse: { one: "مخزن واحد", two: "مخزنان", few: "مخازن", many: "مخزناً", zero: "0 مخازن" } satisfies ArabicPluralForms,
};

export const EXPENSE_CATEGORY_LABELS_AR: Record<string, string> = {
  RENT: "إيجار مخازن ومقرات",
  UTILITIES: "كهرباء ومياه ومرافق",
  MAINTENANCE: "صيانة شاحنات ومعدات",
  SALARIES: "رواتب وعمالة",
  BUFFET: "بوفيه وضيافة",
  GENERAL: "مصروفات عامة",
};

export function translateExpenseCategory(category: string | null | undefined): string {
  const key = String(category || "").trim().toUpperCase();
  if (!key) return "مصروفات عامة";
  return EXPENSE_CATEGORY_LABELS_AR[key] || String(category);
}

export const PAYMENT_METHOD_LABELS_AR: Record<string, string> = {
  CASH: "نقدي",
  CREDIT: "آجل",
  SPLIT: "دفع جزئي",
  BANK_TRANSFER: "تحويل بنكي",
  INSTAPAY: "إنستاباي",
  WALLET: "محفظة إلكترونية",
  CHEQUE: "شيك",
  VODAFONE_CASH: "فودافون كاش",
  CUSTOM: "طريقة مخصصة",
};

export function translatePaymentMethod(method: string | null | undefined): string {
  const key = String(method || "").trim().toUpperCase();
  if (!key) return "غير محدد";
  return PAYMENT_METHOD_LABELS_AR[key] || String(method);
}

export const CUSTOMER_TIER_LABELS_AR: Record<string, string> = {
  RETAIL: "قطاعي",
  WHOLESALE: "جملة",
  SUPER_WHOLESALE: "نصف جملة / جملة الجملة",
  VIP: "كبار العملاء",
};

export function translateCustomerTier(tier: string | null | undefined): string {
  const key = String(tier || "").trim().toUpperCase();
  return CUSTOMER_TIER_LABELS_AR[key] || "قطاعي";
}

export const QUOTE_STATUS_LABELS_AR: Record<string, string> = {
  ACTIVE: "سارٍ وفعال",
  CONVERTED: "تم تحويله لفاتورة",
  CONVERTED_INVOICE: "تم تحويله لفاتورة",
  CONVERTED_RESERVATION: "تم تحويله لحجز",
  EXPIRED: "منتهي الصلاحية",
  REJECTED: "مرفوض",
  CANCELLED: "ملغي",
};

export const EXCEL_FIELD_LABELS_AR: Record<string, string> = {
  code: "كود الصنف",
  barcode: "الباركود",
  name_ar: "اسم الصنف",
  category: "التصنيف",
  base_unit: "وحدة الأساس",
  price: "سعر البيع",
  cost: "التكلفة",
  reorder: "حد إعادة الطلب",
  diameter: "قطر الحديد",
  bag_weight: "وزن الشيكارة",
  opening_qty: "الكمية الافتتاحية",
  unit_cost: "تكلفة الوحدة",
  warehouse: "المخزن",
  reason: "السبب",
  product_details: "تفاصيل الصنف",
};

export function translateExcelField(field: string | null | undefined): string {
  const key = String(field || "").trim();
  return EXCEL_FIELD_LABELS_AR[key] || key || "حقل غير محدد";
}

/**
 * Fixes common Arabic spelling variations in company legal name ("شركه" -> "شركة").
 */
export function normalizeCompanyName(name: string | null | undefined): string {
  const trimmed = String(name || "").trim();
  if (!trimmed) return "شركة شديد لتجارة مواد البناء";
  return trimmed.replace(/(^|\s)شركه(\s|$)/g, "$1شركة$2");
}

/**
 * Builds a word-order-insensitive canonical key for warehouse duplicate checks.
 * Example: "مخزن الأدوات الصحية والسيراميك" === "مخزن السيراميك والأدوات الصحية".
 */
export function normalizeWarehouseNameKey(name: string | null | undefined): string {
  const cleaned = String(name || "")
    .trim()
    .toLocaleLowerCase()
    .replace(/[\u064B-\u065F\u0670\u0640]/g, "") // diacritics + tatweel
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ة/g, "ه")
    .replace(/ى/g, "ي")
    .replace(/[^\p{L}\p{N}\s]+/gu, " ")
    .trim();

  if (!cleaned) return "";

  const tokens = cleaned
    .split(/\s+/)
    .map((token) => {
      let t = token;
      if (t.length > 3 && t.startsWith("وال")) t = t.slice(3);
      else if (t.length > 2 && t.startsWith("ال")) t = t.slice(2);
      else if (t.length > 2 && t.startsWith("و")) t = t.slice(1);
      return t;
    })
    .filter(Boolean);

  return [...new Set(tokens)].sort().join(" ");
}

const ASCII_HANDLE_REGEX = /^[a-z0-9._@-]+$/i;

export function isRawUsernameHandle(value: string | null | undefined): boolean {
  const trimmed = String(value || "").trim();
  return Boolean(trimmed) && ASCII_HANDLE_REGEX.test(trimmed);
}

/**
 * Prefers Arabic display name. For raw ASCII usernames (like "mohamedmsheded" or "osama"),
 * optionally substitutes a configured Arabic display name (e.g. system_admin_name for ADMIN)
 * or appends a clear secondary Arabic role label so pickers stay readable.
 */
export function formatEmployeeDisplayName(params: {
  fullName?: string | null;
  roleCode?: string | null;
  jobTitle?: string | null;
  fallbackArabicName?: string | null;
  includeHandleHint?: boolean;
}): { primary: string; secondary: string | null; isRawHandle: boolean } {
  const raw = String(params.fullName || "").trim();
  const isHandle = isRawUsernameHandle(raw);

  if (!isHandle && raw) {
    return { primary: raw, secondary: null, isRawHandle: false };
  }

  const roleFallback =
    params.roleCode === "ADMIN"
      ? (params.fallbackArabicName && !isRawUsernameHandle(params.fallbackArabicName)
          ? params.fallbackArabicName.trim()
          : "مالك النظام")
      : params.jobTitle && !isRawUsernameHandle(params.jobTitle)
      ? params.jobTitle.trim()
      : params.roleCode === "CASHIER"
      ? "مسؤول مبيعات"
      : params.roleCode === "WAREHOUSE_KEEPER"
      ? "أمين مخزن"
      : params.roleCode === "ACCOUNTANT"
      ? "محاسب"
      : params.roleCode === "DELIVERY"
      ? "مندوب توصيل"
      : "موظف";

  return {
    primary: roleFallback,
    secondary: params.includeHandleHint && raw ? raw : null,
    isRawHandle: isHandle,
  };
}
