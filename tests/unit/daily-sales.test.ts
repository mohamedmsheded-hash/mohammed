import { describe, expect, it } from "vitest";
import { aggregateDailyNetSales, toLocalDateString } from "@/lib/daily-sales";

describe("daily net sales", () => {
  it("attributes returns to the original invoice date instead of the recorded date", () => {
    const invoices = [
      { invoice_date: "2026-12-12", status: "APPROVED", total_amount: 1200 },
      { invoice_date: "2026-12-12", status: "APPROVED", total_amount: 900 },
      { invoice_date: "2026-12-12", status: "APPROVED", total_amount: 800 },
      { invoice_date: "2026-12-12", status: "APPROVED", total_amount: 700 },
      { invoice_date: "2026-12-12", status: "APPROVED", total_amount: 650 },
      { invoice_date: "2026-12-12", status: "APPROVED", total_amount: 600 },
      { invoice_date: "2026-12-12", status: "APPROVED", total_amount: 900 },
      { invoice_date: "2026-12-12", status: "APPROVED", total_amount: 892.37 },
      { invoice_date: "2026-12-12", status: "DRAFT", total_amount: 239969760.03 },
      { invoice_date: "2026-12-12", status: "CANCELLED", total_amount: 50000 },
      { invoice_date: "2026-12-11", status: "APPROVED", total_amount: 10000 },
    ];
    const returns = [
      { return_date: "2026-12-12", original_invoice_date: "2026-12-12", total_refund_amount: 2315.5 },
      { return_date: "2026-12-12", original_invoice_date: "2026-12-11", total_refund_amount: 1000 },
      { return_date: "2026-12-12", original_invoice_date: "2026-12-12", total_refund_amount: 500, status: "VOIDED" },
    ];

    const daily = aggregateDailyNetSales(invoices, returns);
    const today = daily.get("2026-12-12");
    const priorDay = daily.get("2026-12-11");

    expect(today).toEqual({
      invoiceCount: 8,
      grossSalesTotal: 6642.37,
      returnsTotal: 2315.5,
      netSalesTotal: 4326.87,
    });
    expect(priorDay).toEqual({
      invoiceCount: 1,
      grossSalesTotal: 10000,
      returnsTotal: 1000,
      netSalesTotal: 9000,
    });
  });

  it("formats a date using the local calendar date", () => {
    const localDate = new Date(2026, 11, 12, 23, 30);

    expect(toLocalDateString(localDate)).toBe("2026-12-12");
  });
});