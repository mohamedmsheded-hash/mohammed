export const MAX_PRODUCT_PRICE = 1_000_000;

// Matches TEST, E2E, QA as standalone tokens (including next to _, -, digits, or Arabic) and اختبار anywhere.
const TEST_NAME_PATTERN = /(^|[^a-zA-Z])(test|e2e|qa)([^a-zA-Z]|$)|اختبار/i;
const TEST_CODE_PATTERN = /^(TEST|E2E|QA)([-_0-9]|$)/i;

const UNIT_MARKER_PATTERNS = [
  /شيكار[ةه]\s*\d*\s*كجم/g,
  /متر\s*مكعب/g,
  /ألف\s*طوب[ةه]/g,
  /الف\s*طوب[ةه]/g,
];

export function isProductionRuntime(): boolean {
  const vercelEnv = process.env.VERCEL_ENV || process.env.NEXT_PUBLIC_VERCEL_ENV;
  if (vercelEnv) return vercelEnv === "production";
  if (typeof window !== "undefined" && window.location.hostname === "construction-store-erp.vercel.app") {
    return true;
  }
  return process.env.NODE_ENV === "production";
}

export function isTestEntityName(name: string | null | undefined): boolean {
  const clean = String(name || "").trim();
  if (!clean) return false;
  return TEST_NAME_PATTERN.test(clean);
}

export function isTestProductRecord(record: {
  name?: string | null;
  name_ar?: string | null;
  code?: string | null;
  barcode?: string | null;
}): boolean {
  const name = record.name ?? record.name_ar ?? "";
  if (isTestEntityName(name)) return true;
  if (record.code && TEST_CODE_PATTERN.test(record.code.trim())) return true;
  if (record.barcode && TEST_CODE_PATTERN.test(record.barcode.trim())) return true;
  if (looksLikeConcatenatedProductName(name)) return true;
  return false;
}

/**
 * Detects product names that appear to be concatenated across two products/units
 * (e.g. "أسمنت المصرية 42.5 - شيكارة 50 كجمزلط أبيض مكسر 1 - متر مكعب").
 */
export function looksLikeConcatenatedProductName(name: string): boolean {
  const clean = name.trim();
  if (!clean) return false;

  let markerCount = 0;
  for (const pattern of UNIT_MARKER_PATTERNS) {
    const matches = clean.match(pattern);
    if (matches) markerCount += matches.length;
  }
  if (markerCount >= 2) return true;

  // Detect unit word glued directly to the next Arabic word without whitespace (e.g., "كجمزلط", "مكعبحصى")
  if (/كجم[\u0600-\u06FF]/.test(clean) || /مكعب[\u0600-\u06FF]/.test(clean) || /طوب[ةه][\u0600-\u06FF]/.test(clean)) {
    return true;
  }

  return false;
}

export function validateEntityNameGuard(name: string, entityLabel = "السجل"): string | null {
  const clean = String(name || "").trim();
  if (isProductionRuntime() && isTestEntityName(clean)) {
    return `لا يُسمح بإنشاء أو حفظ ${entityLabel} يحتوي على كلمة اختبارية (TEST / E2E / QA / اختبار) في بيئة الإنتاج.`;
  }
  return null;
}

export function validateProductGuard(params: {
  name: string;
  barcode?: string | null;
  code?: string | null;
  prices?: Array<number | null | undefined>;
  enforceNoTestInProd?: boolean;
}): string | null {
  const name = params.name.trim();

  if (looksLikeConcatenatedProductName(name)) {
    return "اسم الصنف يبدو مدمجاً من أكثر من منتج أو وحدة قياس؛ يرجى فصل كل صنف باسم ووحدة مستقلة.";
  }

  if (params.enforceNoTestInProd && isProductionRuntime()) {
    if (isTestEntityName(name)) {
      return "لا يُسمح بإنشاء أو حفظ أصناف اختبارية (TEST / E2E / QA / اختبار) في بيئة الإنتاج.";
    }
    if (params.barcode && TEST_CODE_PATTERN.test(params.barcode.trim())) {
      return "لا يُسمح بإدخال باركود اختباري (TEST / E2E / QA) في بيئة الإنتاج.";
    }
    if (params.code && TEST_CODE_PATTERN.test(params.code.trim())) {
      return "لا يُسمح بإدخال كود صنف اختباري (TEST / E2E / QA) في بيئة الإنتاج.";
    }
  }

  if (params.prices) {
    for (const p of params.prices) {
      if (typeof p === "number" && Number.isFinite(p) && p > MAX_PRODUCT_PRICE) {
        return `سعر الصنف غير منطقي (يتجاوز الحد الأقصى المسموح به ${MAX_PRODUCT_PRICE.toLocaleString("en-US")} ج.م).`;
      }
    }
  }

  return null;
}

export function validateSizeGuard(sizeLabel: string): string | null {
  if (isProductionRuntime() && isTestEntityName(sizeLabel)) {
    return "لا يُسمح بإضافة مقاسات اختبارية (TEST / E2E / QA / اختبار) في بيئة الإنتاج.";
  }
  return null;
}
