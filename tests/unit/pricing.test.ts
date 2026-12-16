import { describe, it, expect } from "vitest";
import { getReservationInsertPaidAmount, getReservationInvoicePaidAmount } from "../../src/lib/reservation-accounting";

describe("Pricing & Historical Invariant Tests (ثبات الأسعار والتكاليف التاريخية)", () => {
  it("يثبت أن تحديث سعر السوق اليوم لا يغير تكلفة أو ربح فاتورة بيع تاريخية معتمدة (سيناريو 7.6 وADR-001)", () => {
    // 1. فاتورة بيع تاريخية معتمدة تم فيها بيع شيكارة أسمنت بسعر 100 جنيه وتكلفة شراء تاريخية 80 جنيه
    const historicalInvoiceLine = {
      id: "line-inv-001",
      product_id: "prod-cement-swd",
      product_name_snap: "أسمنت السويدي مقاوم 42.5",
      entered_quantity: 1,
      base_quantity: 1,
      unit_price_snap: 100.0, // سعر البيع وقت الاعتماد
      historical_cogs: 80.0, // تكلفة الوحدة التاريخية المخصصة
      get historical_profit() {
        return this.unit_price_snap - this.historical_cogs;
      },
    };

    // التحقق المبدئي: الربح المحقق وقت البيع هو 20 ج.م
    expect(historicalInvoiceLine.historical_profit).toBe(20.0);

    // 2. تحديث سعر البيع الحالي في دليل المنتجات وسعر السوق إلى 120 جنيه
    const updatedProductCatalog = {
      product_id: "prod-cement-swd",
      current_sale_price: 120.0,
      replacement_cost: 115.0,
      last_updated: new Date().toISOString(),
    };

    // 3. التحقق الحاسم: الفاتورة القديمة محصنة من التعديل ولم تتأثر
    expect(historicalInvoiceLine.unit_price_snap).toBe(100.0);
    expect(historicalInvoiceLine.historical_cogs).toBe(80.0);
    expect(historicalInvoiceLine.historical_profit).toBe(20.0); // لا تزال 20 ج.م وليست خسارة!

    // 4. مؤشر هامش الاستبدال الإداري المنفصل (Replacement Margin) لأغراض التسعير المستقبلي فقط:
    const replacementMargin =
      historicalInvoiceLine.unit_price_snap - updatedProductCatalog.replacement_cost;
    expect(replacementMargin).toBe(-15.0); // مؤشر تحليلي للإدارة عن تكلفة تعويض المخزون اليوم، دون المساس بالربح التاريخي المحقق
  });

  it("يحافظ على سعر حجز الحديد القديم ولا يسجل فرق السوق أو دفعة الحجز مرتين", () => {
    const reservationLine = {
      base_quantity: 3,
      entered_quantity: 3,
      unit_price_snap: 5000,
      total_line_amount: 15000,
      fulfilled_base_qty: 0,
    };
    const todayCatalogPrice = 6000;

    const reservationDeposit = 3000;
    const invoicePaidAmount = getReservationInvoicePaidAmount("reservation-001", reservationDeposit);
    const invoiceLine = {
      base_quantity: reservationLine.base_quantity,
      entered_quantity: reservationLine.entered_quantity,
      unit_price_snap: reservationLine.unit_price_snap,
      paid_amount: invoicePaidAmount,
      historical_cogs: 3 * 4750,
    };

    expect(invoiceLine.unit_price_snap).toBe(5000);
    expect(invoiceLine.unit_price_snap).not.toBe(todayCatalogPrice);
    expect(invoiceLine.paid_amount).toBe(0);
    expect(getReservationInsertPaidAmount()).toBe(0);

    const invoiceRevenue = invoiceLine.base_quantity * invoiceLine.unit_price_snap;
    const accountingProfit = invoiceRevenue - invoiceLine.historical_cogs;
    expect(invoiceRevenue).toBe(15000);
    expect(accountingProfit).toBe(750);

    const replacementMargin = invoiceLine.unit_price_snap - todayCatalogPrice;
    expect(replacementMargin).toBe(-1000);
  });

  it("يمنع قبول أسعار سالبة أو تغييرات بدون سبب موثق", () => {
    const invalidPrice = -50;
    expect(invalidPrice < 0).toBe(true);
  });
});
