import { describe, expect, it } from "vitest";
import { auditActionLabel, auditFieldDisplays, auditRoleLabel, auditSummary } from "../../src/lib/audit-display";

describe("Arabic audit display", () => {
  it("renders draft cancellation as a readable Arabic sentence without raw enums", () => {
    const summary = auditSummary("CANCEL_DRAFT_INVOICE", "sales_invoices", {
      invoice_number: "INV-2026-00011",
      reason: "خطأ في الكمية",
      status: "CANCELLED",
    });

    expect(summary).toContain("تم إلغاء مسودة الفاتورة INV-2026-00011");
    expect(summary).toContain("خطأ في الكمية");
    expect(summary).not.toContain("CANCEL_DRAFT_INVOICE");
    expect(summary).not.toContain("CANCELLED");
  });

  it("hides identifiers and translates known status values", () => {
    const fields = auditFieldDisplays({ status: "APPROVED", organization_id: "secret-id" });

    expect(fields).toEqual([{ label: "الحالة", value: "معتمدة" }]);
    expect(auditActionLabel("UNKNOWN_ACTION")).toBe("عملية مسجلة");
  });

  it("summarizes product tax changes without exposing internal column names", () => {
    const summary = auditSummary("UPDATE_PRODUCT_TAX", "products", { product_name_snap: "أسمنت السويس" });
    const fields = auditFieldDisplays({ vat_exempt: true, vat_rate_override: 5 });

    expect(summary).toBe("تم تحديث إعدادات ضريبة أسمنت السويس.");
    expect(fields).toEqual([
      { label: "حالة الإعفاء", value: "معفى" },
      { label: "معدل خاص للصنف", value: "5" },
    ]);
  });

  it("fills invoice references from old values and return audit field names", () => {
    const cancellation = auditSummary(
      "CANCEL_DRAFT_INVOICE",
      "sales_invoices",
      { reason: "خطأ في الكمية" },
      { invoice_number: "INV-2026-00011" }
    );
    const returnSummary = auditSummary("SALES_RETURN", "sales_returns", {
      return_number: "RET-2026-00004",
      original_invoice_number: "INV-2026-00012",
    });

    expect(cancellation).toContain("INV-2026-00011");
    expect(returnSummary).toContain("RET-2026-00004 عن الفاتورة INV-2026-00012");
  });

  it("shows the custom role name instead of the generic employee label", () => {
    expect(auditRoleLabel("CUSTOM_RETURNS", "QA كاشير مرتجعات")).toBe("QA كاشير مرتجعات");
  });
});