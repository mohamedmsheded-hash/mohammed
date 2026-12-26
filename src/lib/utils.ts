import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

/**
 * Combines tailwind classes safely with clsx and twMerge
 */
export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

/**
 * Rounds a monetary amount to 2 decimal places without IEEE-754 float noise
 * (e.g. 196.07999999999998 -> 196.08).
 */
export function roundMoney(val: number | string | null | undefined): number {
  const numeric = Number(val);
  if (!Number.isFinite(numeric) || numeric === 0) return 0;
  const abs = Math.abs(numeric);
  const rounded = Math.sign(numeric) * Math.round(abs * (1 + Number.EPSILON) * 100) / 100;
  return Object.is(rounded, -0) ? 0 : rounded;
}

/**
 * Formats a raw number with decimal places
 */
export function formatNumber(val: number, decimals = 2, locale = "ar-EG-u-nu-latn"): string {
  const numeric = Number(val);
  const safeVal = Number.isFinite(numeric) ? numeric : 0;
  return new Intl.NumberFormat(locale, {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(safeVal);
}

/**
 * Formats a currency amount in EGP with proper Arabic numerals or English numbers
 */
export function formatCurrency(amount: number, locale = "ar-EG-u-nu-latn"): string {
  const numeric = Number(amount);
  const safeAmount = Number.isFinite(numeric) ? numeric : 0;
  const formattedAmount = new Intl.NumberFormat(locale, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(safeAmount).replace(/[\u200e\u200f\u061c]/g, "");
  return `${formattedAmount} ج.م.`;
}

/**
 * Formats a quantity with specific unit precision
 */
export function formatUnitLabel(unitCode: string, fallback = "وحدة"): string {
  const normalized = unitCode.trim().toUpperCase();
  const labels: Record<string, string> = {
    BAG: "شيكارة",
    TON: "طن",
    KG: "كيلو",
    M3: "متر مكعب",
    PIECE: "قطعة",
    UNIT: "وحدة",
  };
  return labels[normalized] || fallback;
}

export function formatQuantity(qty: number, unitCode: string, locale = "ar-EG-u-nu-latn"): string {
  const decimals = ["TON", "M3", "KG"].includes(unitCode) ? 3 : 0;
  return new Intl.NumberFormat(locale, {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(qty);
}

/**
 * Formats an ISO date string into readable Arabic date
 */
export function formatDate(dateString: string, locale = "ar-EG-u-nu-latn"): string {
  if (!dateString) return "-";
  return new Intl.DateTimeFormat(locale, {
    year: "numeric",
    month: "short",
    day: "numeric",
  }).format(new Date(dateString));
}
