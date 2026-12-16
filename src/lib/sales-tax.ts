export interface VatRateEntry {
  rate: number;
  effective_from: string;
}

export function resolveEffectiveVatRate(settings: unknown, invoiceDate: string): number {
  const values = settings && typeof settings === "object" ? settings as Record<string, unknown> : {};
  const entries = Array.isArray(values.vat_rates) ? values.vat_rates : [];
  const validEntries = entries.filter((entry): entry is VatRateEntry => {
    if (!entry || typeof entry !== "object") return false;
    const candidate = entry as Record<string, unknown>;
    return typeof candidate.effective_from === "string" &&
      /^\d{4}-\d{2}-\d{2}$/.test(candidate.effective_from) &&
      typeof candidate.rate === "number" &&
      Number.isFinite(candidate.rate) &&
      candidate.rate >= 0 && candidate.rate <= 100;
  });
  const effective = validEntries
    .filter((entry) => entry.effective_from <= invoiceDate)
    .sort((left, right) => right.effective_from.localeCompare(left.effective_from))[0];

  if (effective) return effective.rate;

  const legacyRate = Number(values.vat_rate);
  return Number.isFinite(legacyRate) && legacyRate >= 0 && legacyRate <= 100 ? legacyRate : 14;
}

export function resolveLineVatRate(
  product: { vat_exempt?: boolean | null; vat_rate_override?: number | string | null },
  companyRate: number
): number {
  if (product.vat_exempt) return 0;
  if (product.vat_rate_override === null || product.vat_rate_override === undefined || product.vat_rate_override === "") {
    return companyRate;
  }

  const override = Number(product.vat_rate_override);
  return Number.isFinite(override) && override >= 0 && override <= 100 ? override : companyRate;
}

export function calculateVatAmount(taxableAmount: number, rate: number): number {
  return Number((Math.max(0, taxableAmount) * Math.max(0, rate) / 100).toFixed(2));
}