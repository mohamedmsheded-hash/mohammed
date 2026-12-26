import { describe, expect, it, vi } from "vitest";
import { formatCurrency } from "@/lib/utils";
import {
  tonsToKg,
  kgToTons,
  bagsToKg,
  kgToBags,
  resolveEffectiveBagWeightKg,
  calculateLineWeightKg,
} from "@/lib/weight-conversion";
import {
  buildCustomerStatementRows,
  splitCustomerBalance,
} from "@/lib/customer-statement";
import { aggregateDailyNetSales } from "@/lib/daily-sales";
import {
  computeFilteredSectionTotals,
  isZeroReportRow,
  reportDocumentSchema,
  type ReportColumn,
  type ReportRow,
} from "@/lib/reports";
import { createGoodsReceiptAction } from "@/server/actions/purchases";
import { cancelSalesInvoiceAction, createSalesInvoiceDraft } from "@/server/actions/sales";
import { createExpenseAction } from "@/server/actions/finance";

describe("Round 28 weight conversion and bag weight hierarchy (Items 4 & 7)", () => {
  it("synchronizes tons and kilograms bidirectionally", () => {
    expect(tonsToKg(2.5)).toBe(2500);
    expect(kgToTons(2500)).toBe(2.5);
    expect(kgToTons(1234)).toBe(1.234);
    expect(tonsToKg(1.234)).toBe(1234);
  });

  it("converts bags to/from kg using effective bag weight", () => {
    expect(bagsToKg(40, 50)).toBe(2000);
    expect(kgToBags(2000, 50)).toBe(40);
    expect(bagsToKg(10, 25)).toBe(250);
  });

  it("resolves effective bag weight from size override -> product -> brand default", () => {
    expect(
      resolveEffectiveBagWeightKg({
        sizeBagWeightKg: 42,
        productBagWeightKg: 50,
        brandDefaultBagWeightKg: 55,
      })
    ).toBe(42);

    expect(
      resolveEffectiveBagWeightKg({
        sizeBagWeightKg: null,
        productBagWeightKg: 48,
        brandDefaultBagWeightKg: 55,
      })
    ).toBe(48);

    expect(
      resolveEffectiveBagWeightKg({
        sizeBagWeightKg: null,
        productBagWeightKg: null,
        brandDefaultBagWeightKg: 55,
      })
    ).toBe(55);
  });

  it("calculates line weight in kg based on unit code or explicit weight", () => {
    expect(calculateLineWeightKg({ unitCode: "TON", baseQuantity: 3.2, enteredQuantity: 3.2 })).toBe(3200);
    expect(calculateLineWeightKg({ unitCode: "BAG", baseQuantity: 20, enteredQuantity: 20, bagWeightKg: 50 })).toBe(1000);
    expect(calculateLineWeightKg({ unitCode: "TON", baseQuantity: 1, enteredQuantity: 1, enteredWeightKg: 1050 })).toBe(1050);
  });
});

describe("Round 28 negative customer credit balance and sub-account statement (Items 3 & 12)", () => {
  it("separates negative customer balance as credit advance without altering total receivables", () => {
    const customers = [
      { name: "شركة العربي", balance: 109934.8 },
      { name: "شركة الأمل", balance: 88464.0 },
      { name: "مقاولات الهرم", balance: 17670.0 },
      { name: "أحمد عبد الرحمن (تاريخي)", balance: 13953.6 },
      { name: "مؤسسة النيل", balance: -454906.0 },
    ];

    const nileSplit = splitCustomerBalance(-454906.0);
    expect(nileSplit).toEqual({
      debtorAmount: 0,
      creditAdvanceAmount: 454906,
      statusLabel: "رصيد دائن / دفعة مقدمة",
    });

    const totalReceivables = customers.reduce((sum, c) => sum + splitCustomerBalance(c.balance).debtorAmount, 0);
    expect(Number(totalReceivables.toFixed(2))).toBe(230022.4);
  });

  it("preserves sub_customer_name on parent customer statement rows", () => {
    const rows = buildCustomerStatementRows(
      [
        {
          date: "2026-12-01",
          doc_type: "INVOICE",
          doc_number: "INV-1",
          sub_customer_id: "sub-1",
          sub_customer_name: "فرع التجمع",
          debit: 5000,
          credit: 0,
        },
        {
          date: "2026-12-02",
          doc_type: "RETURN",
          doc_number: "RET-1",
          sub_customer_name: "فرع التجمع",
          debit: 0,
          credit: 1000,
        },
      ],
      4000
    );

    expect(rows).toHaveLength(2);
    expect(rows[0].sub_customer_name).toBe("فرع التجمع");
    expect(rows[1].doc_type).toBe("RETURN");
    expect(rows[1].balance).toBe(4000);
  });
});

describe("Round 28 calendar date consistency and filtered report totals (Items 13, 17, 18)", () => {
  it("attributes Dec 3, 2025 approved invoice strictly to invoice_date", () => {
    const daily = aggregateDailyNetSales(
      [{ invoice_date: "2025-12-03", status: "APPROVED", total_amount: 11764.8 }],
      []
    );
    expect(daily.get("2025-12-03")?.invoiceCount).toBe(1);
    expect(daily.get("2025-12-03")?.netSalesTotal).toBe(11764.8);
  });

  it("filters zero rows and recomputes accurate section totals across reports", () => {
    const columns: ReportColumn[] = [
      { key: "name", label: "العميل", format: "text", align: "start" },
      { key: "amount", label: "المبلغ", format: "currency", align: "end" },
    ];
    const rows: ReportRow[] = [
      { id: "1", cells: { name: "نشط 1", amount: 1500.5 } },
      { id: "2", cells: { name: "خامل", amount: 0 } },
      { id: "3", cells: { name: "نشط 2", amount: 499.5 } },
    ];
    const visible = rows.filter((r) => !isZeroReportRow(r, columns));
    expect(visible).toHaveLength(2);
    expect(computeFilteredSectionTotals(visible, columns, { amount: 2000 })).toEqual({ amount: 2000 });
  });

  it("validates redesigned EXPENSES and EMPLOYEES reports with themes", () => {
    const parsed = reportDocumentSchema.parse({
      type: "EMPLOYEES",
      periodType: "MONTHLY",
      periodStart: "2026-12-01",
      periodEnd: "2026-12-31",
      title: "تقرير حسابات الموظفين",
      periodLabel: "2026-12-01 إلى 2026-12-31",
      fileName: "حسابات_الموظفين",
      generatedAt: "2026-12-14T12:00:00.000Z",
      includeZeroRows: false,
      includeSignatures: false,
      organization: { name: "مؤسسة شديد" },
      kpis: [{ label: "إجمالي المستحق", value: 12000, format: "currency" }],
      sections: [
        {
          title: "الموظفون",
          theme: "violet",
          columns: [
            { key: "name", label: "الموظف", format: "text", align: "start" },
            { key: "balance", label: "الرصيد", format: "currency", align: "end" },
          ],
          rows: [{ id: "emp-1", cells: { name: "محمد علي", balance: 12000 } }],
          totals: { balance: 12000 },
        },
      ],
    });
    expect(parsed.type).toBe("EMPLOYEES");
    expect(parsed.sections[0].theme).toBe("violet");
  });
});

describe("Round 28 action validation returns clear Arabic errors without 500 throws (Item 15)", () => {
  it("createGoodsReceiptAction handles null weights/plate and validates lines cleanly", async () => {
    const res = await createGoodsReceiptAction({
      organization_id: "a0000000-0000-0000-0000-000000000001",
      warehouse_id: "a0000000-0000-0000-0000-000000000002",
      supplier_id: "a0000000-0000-0000-0000-000000000003",
      receipt_date: "2026-12-14",
      truck_plate: null,
      gross_weight_kg: null,
      tare_weight_kg: null,
      net_weight_kg: null,
      lines: [],
    });
    expect(res.success).toBe(false);
    if (!res.success) expect(res.message.length).toBeGreaterThan(5);
  });

  it("createSalesInvoiceDraft returns Arabic error on invalid print_customer_mode (e.g. A4)", async () => {
    const res = await createSalesInvoiceDraft({
      warehouse_id: "a0000000-0000-0000-0000-000000000002",
      invoice_date: "2026-12-14",
      payment_type: "CASH",
      print_customer_mode: "A4" as never,
      lines: [],
    });
    expect(res.success).toBe(false);
    if (!res.success) expect(res.message).toContain("طريقة طباعة");
  });

  it("createExpenseAction returns Arabic message when branch_id and expense_date are missing", async () => {
    const res = await createExpenseAction({
      cashbox_id: "a0000000-0000-0000-0000-000000000004",
      category: "نقل",
      amount: 150,
    } as never);
    expect(res.success).toBe(false);
    if (!res.success) {
      expect(res.message).toContain("الفرع");
      expect(res.message).toContain("تاريخ المصروف");
    }
  });

  it("cancelSalesInvoiceAction returns Arabic error cleanly on invalid draft payload", async () => {
    const res = await cancelSalesInvoiceAction({ invoiceId: "not-a-uuid", reason: "" });
    expect(res.success).toBe(false);
    if (!res.success) expect(res.message).toContain("سبب الإلغاء");
  });
});

describe("Round 29 exact payloads, cashbox balance safety, and NaN currency guard (Items 19, 20, 21)", () => {
  it("never outputs ليس رقمًا when formatting NaN or non-numeric supplier statement balances", () => {
    expect(formatCurrency(Number.NaN)).toBe("0.00 ج.م.");
    expect(formatCurrency(undefined as unknown as number)).toBe("0.00 ج.م.");
    expect(formatCurrency(112400)).not.toContain("ليس رقمًا");
  });

  it("createExpenseAction returns Arabic validation message for a completely empty payload {}", async () => {
    const res = await createExpenseAction({} as never);
    expect(res).toMatchObject({ success: false });
    if (!res.success) {
      expect(res.message).toContain("الفرع");
      expect(res.message).toContain("الخزينة");
      expect(res.message).toContain("تاريخ المصروف");
    }
  });

  it("createGoodsReceiptAction accepts null truck_plate and null weighbridge weights cleanly with valid lines", async () => {
    const mockAuth = await import("@/lib/supabase/auth");
    const spy = vi.spyOn(mockAuth, "getAuthenticatedProfile").mockResolvedValueOnce({
      user: { id: "u1" } as never,
      profile: {
        id: "u1",
        organization_id: "a0000000-0000-0000-0000-000000000001",
        role_code: "ADMIN",
        permissions_json: {},
      } as never,
      supabase: {
        rpc: vi.fn(async () => ({ data: "GR-2026-99999", error: null })),
        from: vi.fn((table: string) => ({
          select: vi.fn(() => ({
            in: async () => ({ data: [], error: null }),
          })),
          insert: vi.fn(() => {
            if (table === "goods_receipts") {
              return {
                select: () => ({
                  single: async () => ({ data: { id: "gr-1", receipt_number: "GR-2026-99999" }, error: null }),
                }),
              };
            }
            return Promise.resolve({ error: null });
          }),
        })),
      } as never,
    });

    const res = await createGoodsReceiptAction({
      organization_id: "a0000000-0000-0000-0000-000000000001",
      warehouse_id: "a0000000-0000-0000-0000-000000000002",
      supplier_id: "a0000000-0000-0000-0000-000000000003",
      receipt_date: "2026-12-14",
      truck_plate: null,
      gross_weight_kg: null,
      tare_weight_kg: null,
      net_weight_kg: null,
      lines: [
        {
          product_id: "a0000000-0000-0000-0000-000000000004",
          entered_unit_id: "a0000000-0000-0000-0000-000000000005",
          received_qty: 10,
          conversion_factor: 1,
          purchase_unit_price: 500,
        },
      ],
    });
    spy.mockRestore();

    expect(res).toEqual({ success: true, receiptId: "gr-1", receiptNumber: "GR-2026-99999" });
  });

  it("cancelSalesInvoiceAction with a nonexistent valid UUID returns a typed Arabic error rather than empty 200", async () => {
    const mockAuth = await import("@/lib/supabase/auth");
    const spy = vi.spyOn(mockAuth, "getAuthenticatedProfile").mockResolvedValueOnce({
      user: { id: "u1" } as never,
      profile: {
        id: "u1",
        organization_id: "a0000000-0000-0000-0000-000000000001",
        role_code: "ADMIN",
        permissions_json: {},
      } as never,
      supabase: {
        rpc: vi.fn(async () => ({
          data: null,
          error: { message: "الفاتورة غير موجودة في المؤسسة الحالية" },
        })),
      } as never,
    });

    const res = await cancelSalesInvoiceAction({
      invoiceId: "00000000-0000-4000-8000-000000000999",
      reason: "محاولة إلغاء فاتورة غير موجودة",
    });
    spy.mockRestore();

    expect(res).toEqual({
      success: false,
      message: "الفاتورة غير موجودة في المؤسسة الحالية",
    });
  });
});
