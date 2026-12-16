import { describe, expect, it } from "vitest";
import { isFinalizedInvoiceStatus } from "../../src/lib/invoice-status";

describe("dashboard finalized invoice totals", () => {
  it("includes approved and completed invoices only", () => {
    expect(isFinalizedInvoiceStatus("APPROVED")).toBe(true);
    expect(isFinalizedInvoiceStatus("COMPLETED")).toBe(true);
    expect(isFinalizedInvoiceStatus("DRAFT")).toBe(false);
    expect(isFinalizedInvoiceStatus("CANCELLED")).toBe(false);
  });
});