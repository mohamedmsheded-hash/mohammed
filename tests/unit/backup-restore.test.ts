import { describe, expect, it } from "vitest";
import { buildRestorePlan } from "../../src/server/services/backup-restore";

const organizationId = "a0000000-0000-4000-8000-000000000001";

describe("buildRestorePlan", () => {
  it("preserves plausible business names, Egyptian amounts, and dates spread across months", () => {
    const result = buildRestorePlan({
      organization: { id: organizationId },
      data: {
        customers: [{ id: "30000000-0000-4000-8000-000000000001", organization_id: organizationId, name_ar: "شركة النخبة للمقاولات", phone: "01023456789" }],
        sales_invoices: [
          {
            id: "60000000-0000-4000-8000-000000000001",
            organization_id: organizationId,
            invoice_number: "INV-2026-0418",
            invoice_date: "2026-08-14",
            total_amount: 184750,
            paid_amount: 100000,
            remaining_balance: 84750,
            sales_invoice_lines: [{
              id: "61000000-0000-4000-8000-000000000001",
              product_name_snap: "حديد تسليح 12 مم",
              historical_profit: 12500,
              cost_allocations: [{ id: "62000000-0000-4000-8000-000000000001", total_cost: 172250 }],
            }],
          },
          {
            id: "60000000-0000-4000-8000-000000000002",
            organization_id: organizationId,
            invoice_number: "INV-2026-0526",
            invoice_date: "2026-11-29",
            total_amount: 63750,
            paid_amount: 63750,
            remaining_balance: 0,
            sales_invoice_lines: [],
          },
        ],
        reservations: [{
          id: "70000000-0000-4000-8000-000000000001",
          organization_id: organizationId,
          remaining_amount: 2500,
          reservation_lines: [{
            id: "71000000-0000-4000-8000-000000000001",
            reservation_id: "70000000-0000-4000-8000-000000000001",
            total_line_amount: 2500,
          }],
        }],
      },
    });

    expect(result.organizationId).toBe(organizationId);
    expect(result.batches.map(({ table }) => table)).toEqual([
      "customers", "sales_invoices", "sales_invoice_lines", "cost_allocations",
      "reservations", "reservation_lines",
    ]);
    expect(result.batches[1].rows.map((row) => row.invoice_date)).toEqual(["2026-08-14", "2026-11-29"]);
    expect(result.batches[1].rows[0]).not.toHaveProperty("remaining_balance");
    expect(result.batches[2].rows[0]).not.toHaveProperty("historical_profit");
    expect(result.batches[3].rows[0].total_cost).toBe(172250);
    expect(result.batches[4].rows[0]).not.toHaveProperty("remaining_amount");
    expect(result.batches[5].rows[0].total_line_amount).toBe(2500);
  });

  it("rejects malformed or organization-less backups before any table writes", () => {
    expect(() => buildRestorePlan({ data: {} })).toThrow("ملف النسخة الاحتياطية لا يطابق صيغة النظام");
    expect(() => buildRestorePlan({ organization: { id: "not-a-uuid" }, data: {} })).toThrow("معرّف الشركة في النسخة غير صالح");
  });

  it("rejects malformed nested rows instead of silently dropping them", () => {
    expect(() => buildRestorePlan({
      organization: { id: organizationId },
      data: { sales_invoices: [{ organization_id: organizationId, sales_invoice_lines: "invalid" }] },
    })).toThrow("بيانات النسخة غير صالحة في sales_invoice_lines");
  });

  it("rejects rows belonging to a different organization before creating a restore plan", () => {
    expect(() => buildRestorePlan({
      organization: { id: organizationId },
      data: { customers: [{ id: "30000000-0000-4000-8000-000000000001", organization_id: "a0000000-0000-4000-8000-000000000002" }] },
    })).toThrow("تحتوي النسخة على سجلات لا تخص الشركة المحددة");
  });

  it("rejects organization-owned top-level rows that omit their tenant id", () => {
    expect(() => buildRestorePlan({
      organization: { id: organizationId },
      data: { customers: [{ id: "30000000-0000-4000-8000-000000000001", name_ar: "شركة النخبة للمقاولات" }] },
    })).toThrow("تحتوي النسخة على سجل رئيسي لا يخص الشركة المحددة");
  });

  it("accepts backups downloaded by the older action response wrapper", () => {
    expect(buildRestorePlan({
      success: true,
      backup: { organization: { id: organizationId }, data: { customers: [] } },
    })).toEqual({ organizationId, batches: [] });
  });

  it("accepts legacy UUID-shaped organization IDs already used by the live seed", () => {
    const legacyOrganizationId = "a0000000-0000-0000-0000-000000000001";
    const result = buildRestorePlan({
      organization: { id: legacyOrganizationId },
      data: { customers: [{ id: "30000000-0000-0000-0000-000000000001", organization_id: legacyOrganizationId }] },
    });

    expect(result.organizationId).toBe(legacyOrganizationId);
    expect(result.batches[0].rows[0].id).toBe("30000000-0000-0000-0000-000000000001");
  });
});