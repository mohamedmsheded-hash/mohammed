import { describe, expect, it } from "vitest";
import { capReturnQuantity, filterFullyReturnedInvoices, quantityFitsUnitPrecision, remainingReturnableQuantity } from "../../src/lib/sales-quantity";

describe("sales unit precision", () => {
  it("rejects fractions for sealed units and accepts whole quantities", () => {
    expect(quantityFitsUnitPrecision(1.5, 0)).toBe(false);
    expect(quantityFitsUnitPrecision(2, 0)).toBe(true);
  });

  it("preserves configured precision for weights, volumes, and counted materials", () => {
    expect(quantityFitsUnitPrecision(0.125, 3)).toBe(true);
    expect(quantityFitsUnitPrecision(1.2345, 3)).toBe(false);
    expect(quantityFitsUnitPrecision(1.25, 2)).toBe(true);
  });

  it("caps return quantities at the remaining original quantity", () => {
    expect(remainingReturnableQuantity(10, 7)).toBe(3);
    expect(remainingReturnableQuantity(10, 12)).toBe(0);
    expect(capReturnQuantity(5, 3)).toBe(3);
    expect(capReturnQuantity(-1, 3)).toBe(0);
  });

  it("filters invoices whose every line is fully returned", () => {
    const invoices = [
      { id: "a", lines: [{ remaining_quantity: 0 }] },
      { id: "b", lines: [{ remaining_quantity: 2 }] },
    ];

    expect(filterFullyReturnedInvoices(invoices).map(({ id }) => id)).toEqual(["b"]);
  });
});