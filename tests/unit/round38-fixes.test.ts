import { describe, expect, it, vi, afterEach } from "vitest";
import {
  formatArabicCount,
  ARABIC_PLURALS,
  translateExpenseCategory,
  translatePaymentMethod,
  translateExcelField,
  normalizeCompanyName,
  formatEmployeeDisplayName,
} from "@/lib/arabic";
import {
  isValidEgyptianPhone,
  formatValidPhoneForDisplay,
  validateDocumentDate,
} from "@/lib/validation";
import { computeInvoiceReturnSummary } from "@/lib/invoice-status";
import {
  isTestEntityName,
  isTestProductRecord,
  looksLikeConcatenatedProductName,
  validateEntityNameGuard,
  validateProductGuard,
} from "@/lib/product-guards";
import {
  computeGoodsReceiptDisplayWeightKg,
  formatWeightKg,
  formatWeightTons,
} from "@/lib/weight-conversion";

describe("Round 38 consolidated fixes", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("formats Arabic plurals properly for 0, 1, 2, 3-10, 11+", () => {
    expect(formatArabicCount(0, ARABIC_PLURALS.branchShort)).toBe("0 فرع");
    expect(formatArabicCount(1, ARABIC_PLURALS.branchShort)).toBe("فرع");
    expect(formatArabicCount(2, ARABIC_PLURALS.branchShort)).toBe("فرعان");
    expect(formatArabicCount(3, ARABIC_PLURALS.branchShort)).toBe("3 فروع");
    expect(formatArabicCount(11, ARABIC_PLURALS.branchShort)).toBe("11 فرع");

    expect(formatArabicCount(2, ARABIC_PLURALS.reservationShort)).toBe("حجزان");
    expect(formatArabicCount(4, ARABIC_PLURALS.alertShort)).toBe("4 تنبيهات");
    expect(formatArabicCount(2, ARABIC_PLURALS.alertShort)).toBe("تنبيهان");
    expect(formatArabicCount(1, ARABIC_PLURALS.invoice)).toBe("فاتورة واحدة");
    expect(formatArabicCount(5, ARABIC_PLURALS.invoice)).toBe("5 فواتير");
  });

  it("translates expense categories, payment methods, and excel keys to Arabic", () => {
    expect(translateExpenseCategory("RENT")).toBe("إيجار مخازن ومقرات");
    expect(translateExpenseCategory("MAINTENANCE")).toBe("صيانة شاحنات ومعدات");
    expect(translateExpenseCategory("SALARIES")).toBe("رواتب وعمالة");
    expect(translatePaymentMethod("CASH")).toBe("نقدي");
    expect(translatePaymentMethod("CREDIT")).toBe("آجل");
    expect(translateExcelField("code")).toBe("كود الصنف");
    expect(translateExcelField("warehouse")).toBe("المخزن");
  });

  it("normalizes company spelling and employee display names", () => {
    expect(normalizeCompanyName("شركه شديد لتجارة مواد البناء")).toBe("شركة شديد لتجارة مواد البناء");
    expect(formatEmployeeDisplayName({ fullName: "mohamedmsheded", roleCode: "ADMIN", fallbackArabicName: "محمد مصطفى" }).primary).toBe("محمد مصطفى");
    expect(formatEmployeeDisplayName({ fullName: "osama", roleCode: "CASHIER", includeHandleHint: true })).toEqual({
      primary: "مسؤول مبيعات",
      secondary: "osama",
      isRawHandle: true,
    });
    expect(formatEmployeeDisplayName({ fullName: "أحمد سالم المبيعات", roleCode: "CASHIER" }).primary).toBe("أحمد سالم المبيعات");
  });

  it("computes invoice remaining due explicitly after full and partial returns (INV-2026-00021 & INV-2026-00029)", () => {
    // Full legacy credit return where debt_reduction_amount was stored as 0
    const inv21 = computeInvoiceReturnSummary({
      status: "APPROVED",
      total_amount: 1003.2,
      paid_amount: 0,
      salesReturns: [{ status: "APPROVED", refund_method: "CREDIT", total_refund_amount: 1003.2, debt_reduction_amount: 0, credit_added_amount: 0 }],
    });
    expect(inv21.netTotalAfterReturns).toBe(0);
    expect(inv21.netRemainingDue).toBe(0);
    expect(inv21.totalDebtReducedByReturns).toBe(1003.2);

    // Partial return with partial payment
    const inv29 = computeInvoiceReturnSummary({
      status: "APPROVED",
      total_amount: 392.16,
      paid_amount: 100,
      salesReturns: [{ status: "APPROVED", refund_method: "CREDIT", total_refund_amount: 196.08, debt_reduction_amount: 196.08, credit_added_amount: 0 }],
    });
    expect(inv29.netTotalAfterReturns).toBe(196.08);
    expect(inv29.netRemainingDue).toBe(96.08);

    // Full cash return never shows negative or original total
    const cashFull = computeInvoiceReturnSummary({
      status: "APPROVED",
      total_amount: 588.24,
      paid_amount: 588.24,
      salesReturns: [{ status: "APPROVED", refund_method: "CASH", total_refund_amount: 588.24 }],
    });
    expect(cashFull.netRemainingDue).toBe(0);
  });

  it("validates Egyptian phone numbers and rejects letters", () => {
    expect(isValidEgyptianPhone("01012345678")).toBe(true);
    expect(isValidEgyptianPhone("+201050527575")).toBe(true);
    expect(isValidEgyptianPhone("011 2233 4455")).toBe(true);
    expect(isValidEgyptianPhone("abcdefghij")).toBe(false);
    expect(isValidEgyptianPhone("12345")).toBe(false);
    expect(formatValidPhoneForDisplay("abcdefghij")).toBeNull();
    expect(formatValidPhoneForDisplay("01012345678")).toBe("01012345678");
  });

  it("rejects test records and concatenated names in production", () => {
    vi.stubEnv("VERCEL_ENV", "production");
    expect(isTestEntityName("E2E-صنف اختبار")).toBe(true);
    expect(isTestEntityName("TEST_PRODUCT")).toBe(true);
    expect(isTestEntityName("QA-Customer")).toBe(true);
    expect(isTestEntityName("أسمنت السويس 42.5 - شيكارة 50 كجم")).toBe(false);
    expect(isTestProductRecord({ name_ar: "أسمنت المصرية 42.5 - شيكارة 50 كجمزلط أبيض مكسر 1 - متر مكعب" })).toBe(true);
    expect(looksLikeConcatenatedProductName("أسمنت المصرية 42.5 - شيكارة 50 كجمزلط أبيض مكسر 1 - متر مكعب")).toBe(true);
    expect(validateEntityNameGuard("E2E-مقاول اختبار", "مقاول")).toContain("اختبارية");
    expect(validateProductGuard({ name: "Test item", barcode: "TEST-001", enforceNoTestInProd: true })).toContain("اختبارية");
    expect(validateProductGuard({ name: "أسمنت السويس", barcode: "6221234560011", prices: [175], enforceNoTestInProd: true })).toBeNull();
  });

  it("rounds floating-point weights cleanly and estimates goods receipt net weight", () => {
    expect(formatWeightTons(0.05000000074505806)).toBe("0.05");
    expect(formatWeightKg(50.00000074505806)).toBe("50");
    expect(
      computeGoodsReceiptDisplayWeightKg({
        netWeightKg: 0,
        grossWeightKg: 0,
        tareWeightKg: 0,
        lines: [{ receivedQty: 5, unitCode: "BAG", bagWeightKg: 50 }],
      })
    ).toEqual({ kg: 250, source: "ESTIMATED" });
    expect(
      computeGoodsReceiptDisplayWeightKg({
        netWeightKg: null,
        lines: [{ receivedQty: 8, unitCode: "TON" }],
      })
    ).toEqual({ kg: 8000, source: "ESTIMATED" });
    expect(
      computeGoodsReceiptDisplayWeightKg({
        netWeightKg: null,
        lines: [{ receivedQty: 20, unitCode: "THOUSAND_BRICKS" }],
      })
    ).toEqual({ kg: 0, source: "UNKNOWN" });
  });

  it("validates goods receipt dates against future and pre-series years", () => {
    expect(validateDocumentDate("2025-12-27", { seriesYear: 2026, todayStr: "2026-12-26", label: "تاريخ الاستلام" })).toContain("2026");
    expect(validateDocumentDate("2026-12-28", { seriesYear: 2026, todayStr: "2026-12-26", label: "تاريخ الاستلام" })).toContain("المستقبل");
    expect(validateDocumentDate("2026-12-26", { seriesYear: 2026, todayStr: "2026-12-26", label: "تاريخ الاستلام" })).toBeNull();
  });
});
