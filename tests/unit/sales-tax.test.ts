import { describe, expect, it } from "vitest";
import { calculateVatAmount, resolveEffectiveVatRate, resolveLineVatRate } from "../../src/lib/sales-tax";

describe("sales VAT snapshots", () => {
  it("selects the latest company rate effective on the invoice date", () => {
    const settings = {
      vat_rates: [
        { rate: 14, effective_from: "2026-01-01" },
        { rate: 15, effective_from: "2026-07-01" },
      ],
    };

    expect(resolveEffectiveVatRate(settings, "2026-06-30")).toBe(14);
    expect(resolveEffectiveVatRate(settings, "2026-07-01")).toBe(15);
  });

  it("supports exempt products and product-specific rates", () => {
    expect(resolveLineVatRate({ vat_exempt: true, vat_rate_override: 5 }, 14)).toBe(0);
    expect(resolveLineVatRate({ vat_rate_override: 5 }, 14)).toBe(5);
    expect(resolveLineVatRate({ vat_rate_override: null }, 14)).toBe(14);
  });

  it("rounds tax per invoice line to currency precision", () => {
    expect(calculateVatAmount(100.01, 14)).toBe(14);
    expect(calculateVatAmount(100, 0)).toBe(0);
  });
});