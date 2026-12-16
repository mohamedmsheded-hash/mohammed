import { describe, expect, it } from "vitest";
import { calculateSalesReturnRefund } from "@/lib/sales-return-refund";

describe("sales return refund", () => {
  it("refunds the gross amount paid, including VAT", () => {
    const refund = calculateSalesReturnRefund({
      enteredQuantity: 1,
      returnedQuantity: 1,
      netAmount: 210.5,
      vatAmount: 29.47,
    });

    expect(refund).toEqual({
      netAmount: 210.5,
      vatAmount: 29.47,
      grossAmount: 239.97,
    });
  });

  it("proportionally refunds VAT for a partial quantity", () => {
    const refund = calculateSalesReturnRefund({
      enteredQuantity: 4,
      returnedQuantity: 1,
      netAmount: 210.5,
      vatAmount: 29.47,
    });

    expect(refund).toEqual({
      netAmount: 52.63,
      vatAmount: 7.37,
      grossAmount: 60,
    });
  });
});
