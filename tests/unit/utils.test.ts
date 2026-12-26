import { describe, expect, it } from "vitest";
import { formatCurrency, roundMoney } from "@/lib/utils";

describe("formatCurrency", () => {
  it("places the currency after a grouped amount", () => {
    expect(formatCurrency(1234567.8)).toBe("1,234,567.80 ج.م.");
  });

  it("keeps the negative sign before the amount", () => {
    expect(formatCurrency(-100)).toBe("-100.00 ج.م.");
  });
});

describe("roundMoney", () => {
  it("eliminates IEEE-754 floating-point noise for input auto-fill", () => {
    expect(roundMoney(196.07999999999998)).toBe(196.08);
    expect(roundMoney(172 + 24.08)).toBe(196.08);
    expect(roundMoney(0.1 + 0.2)).toBe(0.3);
    expect(roundMoney(1.005)).toBe(1.01);
    expect(roundMoney(100.005)).toBe(100.01);
    expect(roundMoney(-196.07999999999998)).toBe(-196.08);
    expect(roundMoney(-0.001)).toBe(0);
    expect(roundMoney(null)).toBe(0);
    expect(roundMoney(undefined)).toBe(0);
    expect(roundMoney("")).toBe(0);
    expect(roundMoney("not-a-number")).toBe(0);
  });
});