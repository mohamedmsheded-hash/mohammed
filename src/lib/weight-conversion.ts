export function tonsToKg(tons: number): number {
  const value = Number(tons || 0);
  if (!Number.isFinite(value)) return 0;
  return Number((value * 1000).toFixed(3));
}

export function kgToTons(kg: number): number {
  const value = Number(kg || 0);
  if (!Number.isFinite(value)) return 0;
  return Number((value / 1000).toFixed(3));
}

/**
 * Formats a weight in tons cleanly for input display (strips IEEE-754 float noise like 0.05000000074505806).
 */
export function formatWeightTons(tons: number | string | null | undefined, maxDecimals = 3): string {
  if (tons == null || tons === "") return "";
  const value = Number(tons);
  if (!Number.isFinite(value) || value === 0) return "";
  return String(Number(value.toFixed(maxDecimals)));
}

/**
 * Formats a weight in kilograms cleanly as whole kg (or up to 1 decimal if fractional) for display.
 */
export function formatWeightKg(kg: number | string | null | undefined): string {
  if (kg == null || kg === "") return "";
  const value = Number(kg);
  if (!Number.isFinite(value) || value === 0) return "";
  return String(Math.round(value * 10) / 10);
}

/**
 * Computes net shipment weight in kg from weighbridge gross/tare when present,
 * otherwise estimates it from goods receipt lines (tons, kg, bags * bag_weight_kg).
 */
export function computeGoodsReceiptDisplayWeightKg(params: {
  netWeightKg?: number | null;
  grossWeightKg?: number | null;
  tareWeightKg?: number | null;
  lines?: Array<{
    receivedQty?: number | null;
    unitCode?: string | null;
    bagWeightKg?: number | null;
  }>;
}): { kg: number; source: "WEIGHBRIDGE" | "ESTIMATED" | "UNKNOWN" } {
  const explicitNet = Number(params.netWeightKg || 0);
  if (Number.isFinite(explicitNet) && explicitNet > 0) {
    return { kg: Math.round(explicitNet * 10) / 10, source: "WEIGHBRIDGE" };
  }
  const gross = Number(params.grossWeightKg || 0);
  const tare = Number(params.tareWeightKg || 0);
  if (Number.isFinite(gross) && gross > 0 && Number.isFinite(tare) && gross > tare) {
    return { kg: Math.round((gross - tare) * 10) / 10, source: "WEIGHBRIDGE" };
  }

  let estimatedKg = 0;
  let hasWeighableLine = false;
  for (const line of params.lines || []) {
    const qty = Number(line.receivedQty || 0);
    if (!Number.isFinite(qty) || qty <= 0) continue;
    const code = String(line.unitCode || "").trim().toUpperCase();
    if (code === "TON") {
      estimatedKg += tonsToKg(qty);
      hasWeighableLine = true;
    } else if (code === "KG") {
      estimatedKg += qty;
      hasWeighableLine = true;
    } else if (code === "BAG") {
      const bagKg = Number(line.bagWeightKg || 0) > 0 ? Number(line.bagWeightKg) : 50;
      estimatedKg += bagsToKg(qty, bagKg);
      hasWeighableLine = true;
    }
  }
  if (hasWeighableLine && estimatedKg > 0) {
    return { kg: Math.round(estimatedKg * 10) / 10, source: "ESTIMATED" };
  }
  return { kg: 0, source: "UNKNOWN" };
}

export function bagsToKg(bags: number, bagWeightKg: number | null | undefined): number {
  const b = Number(bags || 0);
  const w = Number(bagWeightKg || 0);
  if (!Number.isFinite(b) || !Number.isFinite(w) || w <= 0) return 0;
  return Number((b * w).toFixed(3));
}

export function kgToBags(kg: number, bagWeightKg: number | null | undefined): number {
  const k = Number(kg || 0);
  const w = Number(bagWeightKg || 0);
  if (!Number.isFinite(k) || !Number.isFinite(w) || w <= 0) return 0;
  return Number((k / w).toFixed(3));
}

export function resolveEffectiveBagWeightKg(params: {
  sizeBagWeightKg?: number | string | null;
  productBagWeightKg?: number | string | null;
  brandDefaultBagWeightKg?: number | string | null;
}): number | null {
  const candidates = [
    params.sizeBagWeightKg,
    params.productBagWeightKg,
    params.brandDefaultBagWeightKg,
  ];
  for (const candidate of candidates) {
    if (candidate == null || candidate === "") continue;
    const numeric = Number(candidate);
    if (Number.isFinite(numeric) && numeric > 0) return numeric;
  }
  return null;
}

export function calculateLineWeightKg(params: {
  unitCode?: string | null;
  baseQuantity: number;
  enteredQuantity: number;
  enteredWeightKg?: number | null;
  bagWeightKg?: number | null;
}): number {
  if (params.enteredWeightKg != null && Number.isFinite(Number(params.enteredWeightKg)) && Number(params.enteredWeightKg) > 0) {
    return Number(Number(params.enteredWeightKg).toFixed(3));
  }
  const code = String(params.unitCode || "").toUpperCase();
  const baseQty = Number(params.baseQuantity || 0);
  const enteredQty = Number(params.enteredQuantity || 0);
  if (code === "TON") {
    return tonsToKg(baseQty || enteredQty);
  }
  if (code === "KG") {
    return Number((baseQty || enteredQty).toFixed(3));
  }
  if (code === "BAG" && params.bagWeightKg && Number(params.bagWeightKg) > 0) {
    return bagsToKg(baseQty || enteredQty, Number(params.bagWeightKg));
  }
  return 0;
}
