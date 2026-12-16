import { describe, expect, it } from "vitest";
import { buildCustomerStatementRows, projectCreditSettlementBalance } from "@/lib/customer-statement";

describe("customer statement aggregation", () => {
  it("places invoices, receipts, and returns on their correct sides", () => {
    const rows = buildCustomerStatementRows([
      { date: "2026-12-12", doc_type: "INVOICE", doc_number: "INV-2026-00007", debit: 210.5, credit: 0 },
      { date: "2026-12-12", doc_type: "RECEIPT", doc_number: "REC-2026-00004", debit: 0, credit: 100 },
      { date: "2026-12-12", doc_type: "RETURN", doc_number: "RET-2026-00002", debit: 0, credit: 210.5 },
    ], -500);

    expect(rows.map(({ debit, credit }) => ({ debit, credit }))).toEqual([
      { debit: 0, credit: 400 },
      { debit: 210.5, credit: 0 },
      { debit: 0, credit: 100 },
      { debit: 0, credit: 210.5 },
    ]);
    expect(rows[0]?.doc_type).toBe("OPENING");
    expect(rows[0]?.balance).toBe(-400);
    expect(rows.at(-1)?.balance).toBe(-500);
  });

  it("prints a zero-document opening balance when the header is not zero", () => {
    const rows = buildCustomerStatementRows([], -500);

    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ doc_type: "OPENING", debit: 0, credit: 500, balance: -500 });
  });

  it("nets a voided credit return and its reversal to zero", () => {
    const rows = buildCustomerStatementRows([
      { date: "2026-12-12", doc_type: "RETURN", doc_number: "RET-2026-00003", description: "مرتجع ملغي", debit: 0, credit: 300 },
      { date: "2026-12-12", doc_type: "RETURN", doc_number: "RET-2026-00003-REV", description: "عكس المرتجع الملغي", debit: 300, credit: 0 },
    ], 0);

    expect(rows.map(({ debit, credit }) => ({ debit, credit }))).toEqual([
      { debit: 0, credit: 300 },
      { debit: 300, credit: 0 },
    ]);
    expect(rows.at(-1)?.balance).toBe(0);
  });

  it("shows the existing credit settlement projection without changing its rule", () => {
    expect(projectCreditSettlementBalance(500, 210.5)).toBe(289.5);
    expect(projectCreditSettlementBalance(0, 210.5)).toBe(-210.5);
    expect(projectCreditSettlementBalance(-500, 210.5)).toBe(-710.5);
  });
});
