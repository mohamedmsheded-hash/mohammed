import {
  computeFilteredSectionTotals,
  formatReportCell,
  isZeroReportRow,
  reportIsWide,
  type ReportDocumentData,
  type ReportSection,
} from "@/lib/reports";

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function renderSectionHtml(section: ReportSection, includeZeroRows: boolean): string {
  const visibleRows = includeZeroRows ? section.rows : section.rows.filter((row) => !isZeroReportRow(row, section.columns));
  const filteredTotals = section.totals
    ? computeFilteredSectionTotals(visibleRows, section.columns, section.totals)
    : undefined;

  const thead = `<thead><tr>${section.columns
    .map((col) => `<th>${escapeHtml(col.label)}</th>`)
    .join("")}</tr></thead>`;

  const tbody = visibleRows.length === 0
    ? `<tbody><tr><td colspan="${section.columns.length}" style="text-align:center;color:#64748b;padding:14px;">لا توجد بيانات في هذا القسم</td></tr></tbody>`
    : `<tbody>${visibleRows
        .map((row) => {
          const tds = section.columns
            .map((col, idx) => {
              const formatted = escapeHtml(formatReportCell(row.cells[col.key], col.format));
              const cls = col.align === "end" ? "numeric-cell" : "row-label";
              const warning = idx === 0 && row.warning ? `<span class="warning-text">${escapeHtml(row.warning)}</span>` : "";
              return `<td class="${cls}">${formatted}${warning}</td>`;
            })
            .join("");
          return `<tr class="${row.warning ? "warning-row" : ""}">${tds}</tr>`;
        })
        .join("")}</tbody>`;

  const tfoot = filteredTotals && visibleRows.length > 0
    ? `<tfoot><tr>${section.columns
        .map((col, idx) => {
          if (idx === 0) return `<th>الإجمالي</th>`;
          const val = filteredTotals[col.key];
          return `<td class="${col.align === "end" ? "numeric-cell" : ""}">${val !== undefined ? escapeHtml(formatReportCell(val, col.format)) : ""}</td>`;
        })
        .join("")}</tr></tfoot>`
    : "";

  return `
    <section class="report-section">
      <div class="report-section-header">
        <h2 class="report-section-title">${escapeHtml(section.title)}</h2>
        <span class="report-section-count">${visibleRows.length} سجل</span>
      </div>
      <table class="report-table">
        ${thead}
        ${tbody}
        ${tfoot}
      </table>
    </section>
  `;
}

export function renderReportHtml(report: ReportDocumentData): string {
  const wide = reportIsWide(report.sections);
  const kpisHtml = report.kpis.length > 0
    ? `<div class="report-kpis">${report.kpis
        .map(
          (kpi) =>
            `<div class="report-kpi"><span class="report-kpi-label">${escapeHtml(kpi.label)}</span><strong class="report-kpi-value">${escapeHtml(formatReportCell(kpi.value, kpi.format))}</strong></div>`
        )
        .join("")}</div>`
    : "";

  const sectionsHtml = report.sections
    .map((section) => renderSectionHtml(section, report.includeZeroRows))
    .join("");

  const signaturesHtml = report.includeSignatures
    ? `<div class="report-signatures">
        <div><strong>أمين المخزن</strong><span>...................</span></div>
        <div><strong>المحاسب</strong><span>...................</span></div>
        <div><strong>اعتماد الإدارة</strong><span>...................</span></div>
      </div>`
    : "";

  return `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(report.title)}</title>
  <style>
    @page { size: A4 ${wide ? "landscape" : "portrait"}; margin: 10mm; }
    * { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    body { margin: 0; font-family: Tahoma, Arial, sans-serif; color: #0f172a; background: #fff; direction: rtl; font-size: 9.5pt; line-height: 1.5; }
    .report-screen-header { display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; border: 1px solid #cbd5e1; border-inline-start: 4px solid #b45309; padding: 10px 14px; border-radius: 8px; margin-bottom: 12px; background: #fffdf7; }
    .report-company { font-size: 13pt; font-weight: 800; }
    .report-title { font-size: 14pt; font-weight: 800; color: #9a3412; margin: 0 0 4px; }
    .report-meta { font-size: 8.5pt; color: #475569; }
    .report-kpis { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 8px; margin-bottom: 12px; }
    .report-kpi { border: 1px solid #cbd5e1; border-radius: 8px; padding: 7px 10px; background: #f8fafc; break-inside: avoid; }
    .report-kpi-label { display: block; font-size: 8pt; color: #475569; margin-bottom: 2px; }
    .report-kpi-value { display: block; font-size: 10.5pt; font-weight: 800; direction: ltr; text-align: right; }
    .report-section { margin-top: 12px; border: 1px solid #94a3b8; border-radius: 8px; overflow: hidden; }
    .report-section-header { display: flex; justify-content: space-between; align-items: center; padding: 6px 10px; background: #f8fafc; border-bottom: 1px solid #cbd5e1; }
    .report-section-title { font-size: 10.5pt; font-weight: 800; margin: 0; }
    .report-section-count { font-size: 8.5pt; font-weight: 700; color: #475569; }
    .report-table { width: 100%; border-collapse: collapse; font-size: 8.5pt; text-align: right; }
    .report-table th, .report-table td { border-bottom: 1px solid #e2e8f0; border-inline-end: 1px solid #f1f5f9; padding: 6px 8px; vertical-align: middle; }
    .report-table th { background: #f1f5f9; font-weight: 800; }
    .report-table tbody tr:nth-child(even) { background: #f8fafc; }
    .report-table tbody tr.warning-row { background: #fffbeb; }
    .report-table .numeric-cell { direction: ltr; text-align: right; white-space: nowrap; font-weight: 700; }
    .report-table .warning-text { display: block; color: #b45309; font-size: 7.5pt; font-weight: 700; }
    .report-table tfoot th, .report-table tfoot td { background: #f1f5f9; border-top: 2px solid #64748b; font-weight: 800; }
    .report-signatures { display: grid; grid-template-columns: repeat(3, 1fr); gap: 16px; margin-top: 24px; padding-top: 12px; border-top: 1px dashed #cbd5e1; text-align: center; font-size: 9pt; break-inside: avoid; }
    .report-signatures strong { display: block; margin-bottom: 12px; }
  </style>
</head>
<body>
  <div class="report-screen-header">
    <div>
      <div class="report-company">${escapeHtml(report.organization.name)}</div>
      <div class="report-meta">${escapeHtml(report.organization.branch || "")}${report.organization.address ? ` — ${escapeHtml(report.organization.address)}` : ""}${report.organization.hotline ? ` | ${escapeHtml(report.organization.hotline)}` : ""}</div>
    </div>
    <div style="text-align:left">
      <h1 class="report-title">${escapeHtml(report.title)}</h1>
      <div class="report-meta">الفترة: <bdi dir="ltr">${escapeHtml(report.periodLabel)}</bdi></div>
    </div>
  </div>
  ${kpisHtml}
  ${sectionsHtml}
  ${signaturesHtml}
</body>
</html>`;
}
