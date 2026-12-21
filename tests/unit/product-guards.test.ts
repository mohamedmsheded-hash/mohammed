import { describe, it, expect, vi, afterEach } from "vitest";
import {
  looksLikeConcatenatedProductName,
  validateProductGuard,
  validateSizeGuard,
  isTestEntityName,
} from "@/lib/product-guards";

describe("product-guards (Round 32)", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("detects concatenated product names across different units", () => {
    expect(
      looksLikeConcatenatedProductName("أسمنت المصرية 42.5 - شيكارة 50 كجمزلط أبيض مكسر 1 - متر مكعب")
    ).toBe(true);
    expect(
      looksLikeConcatenatedProductName("أسمنت المصرية 42.5 - شيكارة 50 كجم")
    ).toBe(false);
    expect(
      looksLikeConcatenatedProductName("حديد عز تسليح مشرشر")
    ).toBe(false);
  });

  it("rejects prices exceeding 1,000,000 EGP", () => {
    const err = validateProductGuard({
      name: "زلط أبيض",
      prices: [1_000_001],
    });
    expect(err).toContain("1,000,000");

    expect(validateProductGuard({ name: "حديد عز", prices: [45_000] })).toBeNull();
  });

  it("detects test entity names (TEST, E2E, QA, اختبار)", () => {
    expect(isTestEntityName("E2E-صنف اختبار")).toBe(true);
    expect(isTestEntityName("TEST-R30-A1")).toBe(true);
    expect(isTestEntityName("اختبار 30")).toBe(true);
    expect(isTestEntityName("QA cement")).toBe(true);
    expect(isTestEntityName("أسمنت السويس 42.5")).toBe(false);
  });

  it("rejects test product and size names in production", () => {
    vi.stubEnv("VERCEL_ENV", "production");
    expect(
      validateProductGuard({ name: "E2E-صنف اختبار", prices: [100], enforceNoTestInProd: true })
    ).toContain("لا يُسمح");
    expect(validateSizeGuard("اختبار 30")).toContain("لا يُسمح");
    expect(validateSizeGuard("12 مم")).toBeNull();
  });
});
