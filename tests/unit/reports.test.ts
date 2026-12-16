import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ReportDocument } from "@/components/reports/report-document";
import { formatReportCell, isZeroReportRow, reportFileName, reportIsWide, reportTitle, zeroReportRowCount, type ReportColumn, type ReportRow } from "@/lib/reports";
import type { ReportDocumentData } from "@/lib/reports";
import { calculatePeriodClosing, isExcludedPeriodMovement } from "@/lib/report-period";

describe("period movement projection", () => {
  it("closes by period opening plus inbound minus outbound", () => {
    expect(calculatePeriodClosing(0, 136, 41.5)).toBe(94.5);
    expect(calculatePeriodClosing(94.5, 3, 8)).toBe(89.5);
  });

  it("excludes void and correction sources without suppressing real documents", () => {
    expect(isExcludedPeriodMovement("SALES_RETURN_VOID")).toBe(true);
    expect(isExcludedPeriodMovement("SALES_RETURN_CORRECTION")).toBe(true);
    expect(isExcludedPeriodMovement("SALES_RETURN")).toBe(true);
    expect(isExcludedPeriodMovement("GOODS_RECEIPT")).toBe(false);
  });
});

describe("report identity", () => {
  it("creates a distinct daily inventory title and filename", () => {
    expect(reportTitle("INVENTORY_AUDIT", "DAILY", "2026-12-13", "2026-12-13"))
      .toBe("الجرد اليومي ليوم 2026-12-13");
    expect(reportFileName("INVENTORY_AUDIT", "DAILY", "2026-12-13", "2026-12-13"))
      .toBe("جرد_يومي_2026-12-13");
  });

  it("uses the report type rather than the inventory template for debts", () => {
    expect(reportTitle("DEBT_AGING", "CALENDAR", "2026-12-13", "2026-12-13"))
      .toBe("مديونيات العملاء حتى 2026-12-13");
    expect(reportFileName("DEBT_AGING", "CALENDAR", "2026-12-13", "2026-12-13"))
      .toBe("مديونيات_العملاء_2026-12-13");
  });

  it("preserves each audit period in its title and filename", () => {
    expect(reportTitle("INVENTORY_AUDIT", "WEEKLY", "2026-12-07", "2026-12-13"))
      .toBe("الجرد الأسبوعي من 2026-12-07 إلى 2026-12-13");
    expect(reportFileName("INVENTORY_AUDIT", "MONTHLY", "2026-12-01", "2026-12-13"))
      .toBe("جرد_شهري_2026-12");
    expect(reportFileName("INVENTORY_AUDIT", "YEARLY", "2026-01-01", "2026-12-31"))
      .toBe("جرد_سنوي_2026");
    expect(reportFileName("INVENTORY_AUDIT", "CUSTOM", "2026-11-01", "2026-12-13"))
      .toBe("جرد_فترة_2026-11-01_الى_2026-12-13");
  });
});

describe("zero inventory rows", () => {
  const columns: ReportColumn[] = [
    { key: "name", label: "الصنف", format: "text", align: "start" },
    { key: "opening", label: "أول المدة", format: "quantity", align: "center" },
    { key: "closing", label: "الختامي", format: "quantity", align: "center" },
  ];

  it("hides only rows with every numeric value equal to zero", () => {
    const zero: ReportRow = { id: "zero", cells: { name: "منتج", opening: 0, closing: 0 } };
    const nonzero: ReportRow = { id: "nonzero", cells: { name: "أسمنت", opening: 0, closing: -2 } };

    expect(isZeroReportRow(zero, columns)).toBe(true);
    expect(isZeroReportRow(nonzero, columns)).toBe(false);
  });

  it("counts hidden zero rows and selects landscape for wide tables", () => {
    const section = {
      title: "المخزون",
      columns,
      rows: [{ id: "zero", cells: { name: "منتج", opening: 0, closing: 0 } }],
      totals: {},
    };

    expect(zeroReportRowCount([section])).toBe(1);
    expect(reportIsWide([section])).toBe(false);
    expect(reportIsWide([{
      ...section,
      columns: Array.from({ length: 8 }, (_, index) => ({
        key: `column-${index}`, label: `عمود ${index}`, format: "text" as const, align: "start" as const,
      })),
    }])).toBe(true);
  });
});

describe("shared report document", () => {
  it("formats counts without currency-style decimal places", () => {
    expect(formatReportCell(6, "number")).toBe("6");
  });

  it("renders the debt template, totals, and warnings without zero rows or stock columns", () => {
    const report: ReportDocumentData = {
      type: "DEBT_AGING",
      periodType: "CALENDAR",
      periodStart: "2026-12-13",
      periodEnd: "2026-12-13",
      title: "مديونيات العملاء حتى 2026-12-13",
      periodLabel: "2026-12-13 إلى 2026-12-13",
      fileName: "مديونيات_العملاء_2026-12-13",
      generatedAt: "2026-12-13T10:00:00.000Z",
      includeZeroRows: false,
      includeSignatures: false,
      organization: { name: "شركة شديد", branch: "جميع الفروع" },
      kpis: [{ label: "إجمالي المديونيات", value: 100, format: "currency" }],
      sections: [{
        title: "مديونيات العملاء وحدود الائتمان",
        columns: [
          { key: "name", label: "العميل", format: "text", align: "start" },
          { key: "balance", label: "المديونية الحالية", format: "currency", align: "end" },
          { key: "limit", label: "حد الائتمان", format: "currency", align: "end" },
          { key: "status", label: "الموقف", format: "text", align: "start" },
        ],
        rows: [
          { id: "customer", cells: { name: "عميل متجاوز", balance: 100, limit: 80, status: "متجاوز حد الائتمان" }, warning: "تجاوز حد الائتمان" },
          { id: "zero", cells: { name: "عميل بلا رصيد", balance: 0, limit: 0, status: "ضمن الحد" } },
        ],
        totals: { balance: 100 },
      }],
    };
    const markup = renderToStaticMarkup(createElement(ReportDocument, { report }));

    expect(markup).toContain("مديونيات العملاء وحدود الائتمان");
    expect(markup).toContain("الإجمالي");
    expect(markup).toContain("100.00 ج.م.");
    expect(markup).toContain("تحذير: تجاوز حد الائتمان");
    expect(markup).not.toContain("عميل بلا رصيد");
    expect(markup).not.toContain("أول المدة");
  });
});