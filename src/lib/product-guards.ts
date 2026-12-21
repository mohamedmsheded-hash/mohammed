export const MAX_PRODUCT_PRICE = 1_000_000;

const TEST_NAME_PATTERN = /\b(test|e2e|qa)\b|اختبار/i;

const UNIT_MARKER_PATTERNS = [
  /شيكارة\s*\d*\s*كجم/g,
  /متر\s*مكعب/g,
  /ألف\s*طوبة/g,
];

export function isProductionRuntime(): boolean {
  return process.env.VERCEL_ENV === "production" || process.env.NODE_ENV === "production";
}

export function isTestEntityName(name: string): boolean {
  return TEST_NAME_PATTERN.test(name.trim());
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
  if (/كجم[\u0600-\u06FF]/.test(clean) || /مكعب[\u0600-\u06FF]/.test(clean) || /طوبة[\u0600-\u06FF]/.test(clean)) {
    return true;
  }

  return false;
}

export function validateProductGuard(params: {
  name: string;
  prices?: Array<number | null | undefined>;
  enforceNoTestInProd?: boolean;
}): string | null {
  const name = params.name.trim();

  if (looksLikeConcatenatedProductName(name)) {
    return "اسم الصنف يبدو مدمجاً من أكثر من منتج أو وحدة قياس؛ يرجى فصل كل صنف باسم ووحدة مستقلة.";
  }

  if (params.enforceNoTestInProd && isProductionRuntime() && isTestEntityName(name)) {
    return "لا يُسمح بإنشاء أو حفظ أصناف اختبارية (TEST / E2E / QA / اختبار) في بيئة الإنتاج.";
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
