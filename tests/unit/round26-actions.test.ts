import { describe, expect, it } from "vitest";
import { aggregateDailyNetSales } from "@/lib/daily-sales";
import { createExpenseAction } from "@/server/actions/finance";
import { createGoodsReceiptAction } from "@/server/actions/purchases";
import { cancelSalesInvoiceAction, createSalesInvoiceDraft } from "@/server/actions/sales";

describe("Round 26 historical reporting and action validation", () => {
  it("attributes an approved invoice to its invoice date, not its creation date", () => {
    const report = aggregateDailyNetSales(
      [{ invoice_date: "2025-12-03", status: "APPROVED", total_amount: 11764.8 }],
      []
    );

    expect(report.get("2025-12-03")).toMatchObject({ invoiceCount: 1, grossSalesTotal: 11764.8 });
    expect(report.has("2026-12-13")).toBe(false);
  });

  it("accepts null weighbridge values and returns a typed validation error for missing lines", async () => {
    const result = await createGoodsReceiptAction({
      organization_id: "a0000000-0000-0000-0000-000000000001",
      warehouse_id: "a0000000-0000-0000-0000-000000000002",
      supplier_id: "a0000000-0000-0000-0000-000000000003",
      receipt_date: "2026-12-13",
      truck_plate: null,
      gross_weight_kg: null,
      tare_weight_kg: null,
      net_weight_kg: null,
      lines: [],
    });

    expect(result).toMatchObject({ success: false });
    if (!result.success) expect(result.message).toContain("يجب إضافة صنف واحد على الأقل");
  });

  it("returns an Arabic validation message for an unsupported customer print mode", async () => {
    const result = await createSalesInvoiceDraft({
      warehouse_id: "a0000000-0000-0000-0000-000000000002",
      invoice_date: "2026-12-13",
      payment_type: "CASH",
      print_customer_mode: "INVALID" as "PARENT_ONLY",
      lines: [],
    });

    expect(result).toMatchObject({ success: false });
    if (!result.success) expect(result.message).toContain("طريقة طباعة بيانات العميل");
  });

  it("reports both missing branch and expense date as Arabic validation errors", async () => {
    const result = await createExpenseAction({
      cashbox_id: "a0000000-0000-0000-0000-000000000004",
      category: "مصاريف نقل",
      amount: 100,
    } as never);

    expect(result).toMatchObject({ success: false });
    if (!result.success) {
      expect(result.message).toContain("الفرع");
      expect(result.message).toContain("تاريخ المصروف");
    }
  });

  it("returns Arabic validation feedback for invalid draft cancellation input", async () => {
    const result = await cancelSalesInvoiceAction({ invoiceId: "invalid", reason: "" });

    expect(result).toMatchObject({ success: false });
    if (!result.success) expect(result.message).toContain("سبب الإلغاء");
  });
});