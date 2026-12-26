import { z } from "zod";

/**
 * Egyptian mobile phone rule:
 * - 11 digits starting with 010, 011, 012, or 015
 * - OR +20 followed by 10 digits starting with 10, 11, 12, or 15
 * Spaces, dashes, and parentheses are stripped before checking.
 */
export const EGYPTIAN_MOBILE_REGEX = /^(01[0125]\d{8}|\+201[0125]\d{8})$/;

export function normalizePhoneInput(raw: string | null | undefined): string {
  return String(raw || "").replace(/[\s\-()]/g, "").trim();
}

export function isValidEgyptianPhone(raw: string | null | undefined): boolean {
  const cleaned = normalizePhoneInput(raw);
  if (!cleaned) return false;
  return EGYPTIAN_MOBILE_REGEX.test(cleaned);
}

export const EGYPTIAN_PHONE_ERROR_MESSAGE =
  "رقم الهاتف يجب أن يكون رقماً مصرياً صحيحاً (11 رقماً يبدأ بـ 01 أو يبدأ بـ +20).";

export const EgyptianPhoneSchema = z
  .string()
  .trim()
  .transform((val) => normalizePhoneInput(val))
  .refine((val) => EGYPTIAN_MOBILE_REGEX.test(val), EGYPTIAN_PHONE_ERROR_MESSAGE);

export const OptionalEgyptianPhoneSchema = z
  .string()
  .trim()
  .optional()
  .nullable()
  .transform((val) => {
    const cleaned = normalizePhoneInput(val);
    return cleaned || null;
  })
  .refine((val) => !val || EGYPTIAN_MOBILE_REGEX.test(val), EGYPTIAN_PHONE_ERROR_MESSAGE);

/**
 * Returns a clean display phone string or null if stored phone is corrupt (e.g. "abcdefghij").
 */
export function formatValidPhoneForDisplay(raw: string | null | undefined): string | null {
  const cleaned = normalizePhoneInput(raw);
  if (!cleaned || !EGYPTIAN_MOBILE_REGEX.test(cleaned)) return null;
  return String(raw || "").trim();
}

/**
 * Validates that a document date is a valid YYYY-MM-DD date, is not in the future,
 * and is not before the series start year (e.g., 2026 for GR-2026-...).
 */
export function validateDocumentDate(
  dateStr: string,
  options?: {
    seriesYear?: number;
    todayStr?: string;
    label?: string;
  }
): string | null {
  const label = options?.label || "تاريخ المستند";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
    return `${label} غير صحيح. استخدم الصيغة YYYY-MM-DD.`;
  }
  const [y, m, d] = dateStr.split("-").map(Number);
  const parsed = new Date(Date.UTC(y, m - 1, d));
  if (
    Number.isNaN(parsed.getTime()) ||
    parsed.getUTCFullYear() !== y ||
    parsed.getUTCMonth() + 1 !== m ||
    parsed.getUTCDate() !== d
  ) {
    return `${label} غير صالح تقويمياً.`;
  }

  const today = options?.todayStr || new Date().toISOString().slice(0, 10);
  const seriesYear = options?.seriesYear ?? Number(today.slice(0, 4));
  const minDate = `${seriesYear}-01-01`;

  if (dateStr > today) {
    return `${label} (${dateStr}) لا يمكن أن يكون في المستقبل بعد تاريخ اليوم (${today}).`;
  }
  if (dateStr < minDate) {
    return `${label} (${dateStr}) يسبق بداية سلسلة المستندات للعام ${seriesYear} (${minDate}).`;
  }
  return null;
}
