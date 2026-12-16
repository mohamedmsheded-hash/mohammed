import { describe, expect, it } from "vitest";
import { hasSalesLineForTotals, isSalesFormComplete } from "@/lib/sales-form";

describe("sales totals visibility", () => {
  it("waits for a selected product with a positive quantity", () => {
    expect(hasSalesLineForTotals([])).toBe(false);
    expect(hasSalesLineForTotals([{ productId: "", quantity: 1 }])).toBe(false);
    expect(hasSalesLineForTotals([{ productId: "product-1", quantity: 0 }])).toBe(false);
    expect(hasSalesLineForTotals([{ productId: "product-1", quantity: 1 }])).toBe(true);
  });
});

describe("sales form completeness", () => {
  it("rejects an empty form", () => {
    expect(isSalesFormComplete({
      customerId: "",
      warehouseId: "",
      paymentType: "CASH",
      paymentMethodId: "",
      lines: [],
      quantityPrecisionValid: true,
    })).toBe(false);
  });

  it("rejects a line without a product, positive quantity, price, or stock", () => {
    expect(isSalesFormComplete({
      customerId: "customer-1",
      warehouseId: "warehouse-1",
      paymentType: "CASH",
      paymentMethodId: "method-1",
      lines: [{ productId: "", quantity: 1, unitPrice: 10, availableQuantity: 5 }],
      quantityPrecisionValid: true,
    })).toBe(false);

    expect(isSalesFormComplete({
      customerId: "customer-1",
      warehouseId: "warehouse-1",
      paymentType: "CASH",
      paymentMethodId: "method-1",
      lines: [{ productId: "product-1", quantity: 6, unitPrice: 10, availableQuantity: 5 }],
      quantityPrecisionValid: true,
    })).toBe(false);
  });

  it("allows approval only for a complete, in-stock form", () => {
    expect(isSalesFormComplete({
      customerId: "customer-1",
      warehouseId: "warehouse-1",
      paymentType: "CASH",
      paymentMethodId: "method-1",
      lines: [{ productId: "product-1", quantity: 2, unitPrice: 10, availableQuantity: 5 }],
      quantityPrecisionValid: true,
    })).toBe(true);
  });

  it("rejects invalid quantity precision", () => {
    expect(isSalesFormComplete({
      customerId: "customer-1",
      warehouseId: "warehouse-1",
      paymentType: "CASH",
      paymentMethodId: "method-1",
      lines: [{ productId: "product-1", quantity: 1.25, unitPrice: 10, availableQuantity: 5 }],
      quantityPrecisionValid: false,
    })).toBe(false);
  });
});
