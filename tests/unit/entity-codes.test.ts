import { describe, expect, it } from "vitest";
import { generateEntityCode } from "@/server/services/entity-codes";

describe("generateEntityCode", () => {
  it("creates prefixed, fixed-length uppercase codes", () => {
    expect(generateEntityCode("product")).toMatch(/^PRO-[A-F0-9]{16}$/);
    expect(generateEntityCode("wh")).toMatch(/^WH-[A-F0-9]{16}$/);
  });

  it("generates distinct codes for newly created entities", () => {
    const codes = Array.from({ length: 100 }, () => generateEntityCode("CUS"));
    expect(new Set(codes).size).toBe(codes.length);
  });

  it("rejects prefixes that are too short", () => {
    expect(() => generateEntityCode("x")).toThrow("بادئة الكود غير صالحة");
  });
});