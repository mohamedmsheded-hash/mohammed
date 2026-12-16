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
