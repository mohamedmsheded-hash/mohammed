import { z } from "zod";
import { formatCurrency, formatNumber } from "@/lib/utils";

export const reportTypeSchema = z.enum(["DAY_DETAIL", "INVENTORY_AUDIT", "DEBT_AGING", "EXPENSES", "EMPLOYEES"]);
export const reportPeriodSchema = z.enum(["CALENDAR", "DAILY", "WEEKLY", "MONTHLY", "YEARLY", "CUSTOM"]);

const reportCellSchema = z.union([z.string(), z.number(), z.boolean(), z.null()]);

export const reportDocumentSchema = z.object({
  type: reportTypeSchema,
  periodType: reportPeriodSchema,
  periodStart: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  periodEnd: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  title: z.string().min(1).max(160),
  periodLabel: z.string().min(1).max(240),
  fileName: z.string().min(1).max(180),
  generatedAt: z.string().datetime(),
  includeZeroRows: z.boolean().default(false),
  includeSignatures: z.boolean().default(false),
  organization: z.object({
    name: z.string().max(160),
    branch: z.string().max(160).optional(),
    address: z.string().max(300).optional(),
    hotline: z.string().max(80).optional(),
    taxNumber: z.string().max(80).optional(),
    commercialReg: z.string().max(80).optional(),
  }),
  kpis: z.array(z.object({
    label: z.string().max(120),
    value: reportCellSchema,
    format: z.enum(["currency", "number", "text"]).optional(),
  })).max(8),
  sections: z.array(z.object({
    title: z.string().min(1).max(160),
    theme: z.enum(["blue", "emerald", "amber", "violet", "rose", "slate"]).optional(),
    columns: z.array(z.object({
      key: z.string().min(1).max(80),
      label: z.string().min(1).max(120),
      format: z.enum(["currency", "quantity", "number", "text"]),
      align: z.enum(["start", "center", "end"]).default("start"),
    })).min(1).max(20),
    rows: z.array(z.object({
      id: z.string().min(1).max(120),
      cells: z.record(z.string(), reportCellSchema),
      warning: z.string().max(240).optional(),
    })).max(20000),
    totals: z.record(z.string(), reportCellSchema),
  })).max(20),
});

export type ReportType = z.infer<typeof reportTypeSchema>;
export type ReportPeriod = z.infer<typeof reportPeriodSchema>;
export type ReportDocumentData = z.infer<typeof reportDocumentSchema>;
export type ReportSection = ReportDocumentData["sections"][number];
export type ReportColumn = ReportSection["columns"][number];
export type ReportRow = ReportSection["rows"][number];

export function reportTitle(type: ReportType, periodType: ReportPeriod, start: string, end: string): string {
  if (type === "DAY_DETAIL") return `حركة يوم ${start}`;
  if (type === "DEBT_AGING") return `مديونيات العملاء حتى ${end}`;
  if (type === "EXPENSES") return `تقرير المصروفات من ${start} إلى ${end}`;
  if (type === "EMPLOYEES") return `تقرير حسابات وعمولات الموظفين من ${start} إلى ${end}`;

  const titles: Record<Exclude<ReportPeriod, "CALENDAR">, string> = {
    DAILY: `الجرد اليومي ليوم ${start}`,
    WEEKLY: `الجرد الأسبوعي من ${start} إلى ${end}`,
    MONTHLY: `الجرد الشهري لشهر ${start.slice(0, 7)}`,
    YEARLY: `الجرد السنوي لعام ${start.slice(0, 4)}`,
    CUSTOM: `جرد فترة مخصصة من ${start} إلى ${end}`,
  };
  return titles[periodType === "CALENDAR" ? "DAILY" : periodType];
}

export function reportFileName(type: ReportType, periodType: ReportPeriod, start: string, end: string): string {
  if (type === "DAY_DETAIL") return `حركة_يومية_${start}`;
  if (type === "DEBT_AGING") return `مديونيات_العملاء_${end}`;
  if (type === "EXPENSES") return `تقرير_المصروفات_${start}_الى_${end}`;
  if (type === "EMPLOYEES") return `حسابات_الموظفين_${start}_الى_${end}`;

  const names: Record<Exclude<ReportPeriod, "CALENDAR">, string> = {
    DAILY: `جرد_يومي_${start}`,
    WEEKLY: `جرد_اسبوعي_${start}_الى_${end}`,
    MONTHLY: `جرد_شهري_${start.slice(0, 7)}`,
    YEARLY: `جرد_سنوي_${start.slice(0, 4)}`,
    CUSTOM: `جرد_فترة_${start}_الى_${end}`,
  };
  return names[periodType === "CALENDAR" ? "DAILY" : periodType];
}

export function isZeroReportRow(row: ReportRow, columns: ReportColumn[]): boolean {
  const numericColumns = columns.filter((column) => column.format !== "text");
  return numericColumns.length > 0 && numericColumns.every((column) => {
    const value = row.cells[column.key];
    return value == null || value === "" || Number(value) === 0;
  });
}

export function computeFilteredSectionTotals(
  visibleRows: ReportRow[],
  columns: ReportColumn[],
  templateTotals: Record<string, string | number | boolean | null>
): Record<string, string | number | boolean | null> {
  const nextTotals: Record<string, string | number | boolean | null> = {};
  for (const col of columns) {
    const templateValue = templateTotals[col.key];
    if (templateValue == null) continue;
    if (col.format === "text") {
      nextTotals[col.key] = templateValue;
      continue;
    }
    const sum = visibleRows.reduce((acc, row) => {
      const val = Number(row.cells[col.key] ?? 0);
      return acc + (Number.isFinite(val) ? val : 0);
    }, 0);
    const decimals = col.format === "currency" ? 2 : col.format === "quantity" ? 3 : 2;
    const factor = 10 ** decimals;
    nextTotals[col.key] = Math.round(sum * factor) / factor;
  }
  return nextTotals;
}

export function formatReportCell(value: string | number | boolean | null, format: ReportColumn["format"] | "text" = "text"): string {
  if (value == null || value === "") return "-";
  if (typeof value === "boolean") return value ? "نعم" : "لا";
  if (typeof value === "string" && format === "text") return value;

  const numericValue = Number(value);
  if (!Number.isFinite(numericValue)) return String(value);
  if (format === "currency") return formatCurrency(numericValue);
  if (format === "quantity") return formatNumber(numericValue, 3);
  if (format === "number") return formatNumber(numericValue, 0);
  return String(value);
}

export function zeroReportRowCount(sections: ReportSection[]): number {
  return sections.reduce((total, section) => total + section.rows.filter((row) => isZeroReportRow(row, section.columns)).length, 0);
}

export function reportIsWide(sections: ReportSection[]): boolean {
  return sections.some((section) => section.columns.length > 7);
}