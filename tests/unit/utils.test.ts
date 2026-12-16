import { describe, expect, it } from "vitest";
import { formatCurrency } from "@/lib/utils";

describe("formatCurrency", () => {
  it("places the currency after a grouped amount", () => {
    expect(formatCurrency(1234567.8)).toBe("1,234,567.80 ج.م.");
  });

  it("keeps the negative sign before the amount", () => {
    expect(formatCurrency(-100)).toBe("-100.00 ج.م.");
  });
});