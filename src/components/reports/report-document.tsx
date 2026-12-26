import React from "react";
import { ARABIC_PLURALS, formatArabicCount, normalizeCompanyName } from "@/lib/arabic";
import {
  computeFilteredSectionTotals,
  formatReportCell,
  isZeroReportRow,
  reportIsWide,
  type ReportDocumentData,
  type ReportSection,
} from "@/lib/reports";

const SECTION_THEMES = ["amber", "blue", "emerald", "violet", "rose", "slate"] as const;

const reportStyles = `
.report-document{color:#0f172a;background:#ffffff;font-family:Cairo,'Noto Sans Arabic',Tahoma,Arial,sans-serif;direction:rtl;font-size:14px;line-height:1.65;border-radius:16px;padding:24px;border:1px solid #e2e8f0;box-shadow:0 4px 20px rgba(15,23,42,0.05)}
.report-screen-header{display:flex;justify-content:space-between;align-items:flex-start;gap:20px;background:linear-gradient(135deg,#fffbeb 0%,#f8fafc 55%,#eff6ff 100%);border:1px solid #e2e8f0;border-inline-start:6px solid #b45309;border-radius:14px;padding:18px 22px;margin-bottom:20px}
.report-badge{display:inline-block;background:#fef3c7;color:#92400e;border:1px solid #fde68a;border-radius:999px;padding:2px 10px;font-size:11px;font-weight:800;margin-bottom:6px}
.report-company{font-size:20px;font-weight:900;color:#0f172a;letter-spacing:-0.01em}
.report-meta{font-size:13px;color:#475569;line-height:1.75;font-weight:600}
.report-title{font-size:21px;font-weight:900;color:#9a3412;margin:0 0 4px}
.report-kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:14px;margin:0 0 24px}
.report-kpi{border-radius:14px;border:1px solid #e2e8f0;padding:14px 16px;min-width:0;position:relative;overflow:hidden;background:#f8fafc}
.report-kpi[data-accent="0"]{background:linear-gradient(180deg,#fffbeb,#ffffff);border-color:#fde68a;border-top:4px solid #d97706}
.report-kpi[data-accent="1"]{background:linear-gradient(180deg,#eff6ff,#ffffff);border-color:#bfdbfe;border-top:4px solid #2563eb}
.report-kpi[data-accent="2"]{background:linear-gradient(180deg,#ecfdf5,#ffffff);border-color:#a7f3d0;border-top:4px solid #059669}
.report-kpi[data-accent="3"]{background:linear-gradient(180deg,#f5f3ff,#ffffff);border-color:#ddd6fe;border-top:4px solid #7c3aed}
.report-kpi[data-accent="4"]{background:linear-gradient(180deg,#ecfeff,#ffffff);border-color:#a5f3fc;border-top:4px solid #0891b2}
.report-kpi[data-accent="5"]{background:linear-gradient(180deg,#fff1f2,#ffffff);border-color:#fecdd3;border-top:4px solid #e11d48}
.report-kpi-label{display:block;color:#475569;font-size:12.5px;font-weight:700;line-height:1.5;margin-bottom:6px}
.report-kpi-value{display:block;font-size:19px;font-weight:900;color:#0f172a;font-variant-numeric:tabular-nums;direction:ltr;unicode-bidi:isolate;text-align:right;overflow-wrap:anywhere}
.report-section{margin-top:24px;border-radius:14px;border:1px solid #cbd5e1;overflow:hidden;background:#ffffff}
.report-section-header{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:12px 18px;border-bottom:2px solid #e2e8f0}
.report-section-count{font-size:12px;font-weight:800;border-radius:999px;padding:2px 10px;background:rgba(255,255,255,0.85);border:1px solid rgba(15,23,42,0.1)}
.report-section-title{font-size:16px;font-weight:900;margin:0}
.report-section[data-theme="amber"] .report-section-header{background:#fffbeb;border-bottom-color:#fcd34d;color:#92400e}
.report-section[data-theme="blue"] .report-section-header{background:#eff6ff;border-bottom-color:#93c5fd;color:#1e40af}
.report-section[data-theme="emerald"] .report-section-header{background:#ecfdf5;border-bottom-color:#6ee7b7;color:#065f46}
.report-section[data-theme="violet"] .report-section-header{background:#f5f3ff;border-bottom-color:#c4b5fd;color:#5b21b6}
.report-section[data-theme="rose"] .report-section-header{background:#fff1f2;border-bottom-color:#fda4af;color:#9f1239}
.report-section[data-theme="slate"] .report-section-header{background:#f1f5f9;border-bottom-color:#cbd5e1;color:#1e293b}
.report-table-wrap{overflow:auto;max-height:72vh}
.report-table{width:100%;border-collapse:collapse;font-size:13.5px;text-align:right}
.report-table caption{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0}
.report-table th,.report-table td{border-bottom:1px solid #e2e8f0;border-inline-end:1px solid #f1f5f9;padding:11px 14px;vertical-align:middle}
.report-table th:last-child,.report-table td:last-child{border-inline-end:0}
.report-table th{background:#f8fafc;color:#1e293b;font-weight:800;font-size:13px;white-space:nowrap}
.report-table thead th{position:sticky;top:0;z-index:1;box-shadow:inset 0 -2px 0 #cbd5e1}
.report-table tbody tr:nth-child(even){background:#f8fafc}
.report-table tbody tr:hover{background:#eff6ff66}
.report-table tbody tr.warning-row{background:#fffbeb}
.report-table .row-label{font-weight:800;color:#0f172a;white-space:normal;min-width:140px}
.report-table .warning-text{display:block;color:#b45309;font-size:11.5px;font-weight:800;margin-top:2px;white-space:normal}
.report-table .numeric-cell{font-variant-numeric:tabular-nums;direction:ltr;unicode-bidi:isolate;text-align:right;white-space:nowrap;font-weight:700;color:#0f172a}
.report-table tfoot th,.report-table tfoot td{background:#f1f5f9;border-top:2px solid #64748b;border-bottom:0;font-weight:900;color:#0f172a;padding:12px 14px}
.report-section[data-theme="amber"] .report-table tfoot th,.report-section[data-theme="amber"] .report-table tfoot td{background:#fef3c755;border-top-color:#d97706}
.report-section[data-theme="blue"] .report-table tfoot th,.report-section[data-theme="blue"] .report-table tfoot td{background:#dbeafe55;border-top-color:#2563eb}
.report-section[data-theme="emerald"] .report-table tfoot th,.report-section[data-theme="emerald"] .report-table tfoot td{background:#d1fae555;border-top-color:#059669}
.report-mobile-cards{display:none}
.report-mobile-card{border:1px solid #cbd5e1;border-inline-start:5px solid #b45309;border-radius:10px;padding:12px 14px;margin:10px;background:#fff}
.report-mobile-card.warning-row{border-inline-start-color:#d97706;background:#fffbeb}
.report-mobile-name{font-weight:900;font-size:14.5px;margin:0 0 8px;overflow-wrap:anywhere;color:#0f172a}
.report-mobile-field{display:flex;justify-content:space-between;gap:12px;padding:6px 0;border-top:1px solid #e2e8f0;font-size:13px}
.report-mobile-total{display:flex;flex-direction:column;align-items:stretch;gap:6px;margin:12px 10px;padding:12px;background:#f8fafc;border-radius:10px;border-top:2px solid #475569;font-weight:800}
.report-mobile-label{font-weight:700;color:#475569;flex:0 0 46%}
.report-mobile-value{min-width:0;text-align:left;overflow-wrap:anywhere;font-variant-numeric:tabular-nums}
.report-repeat-heading{display:none}
.report-footer{display:none}
@media(max-width:639px){
  .report-document{padding:12px;border-radius:12px}
  .report-screen-header{flex-direction:column;gap:10px;padding:14px}
  .report-company{font-size:16px}
  .report-title{font-size:17px}
  .report-kpis{grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}
  .report-kpi{padding:10px}
  .report-kpi-value{font-size:15px}
  .report-table-wrap{display:none}
  .report-mobile-cards{display:block}
}
@media print{
  @page{size:A4 portrait;margin:10mm;@bottom-center{content:"صفحة " counter(page) " من " counter(pages);font-family:Cairo,Tahoma,Arial,sans-serif;font-size:8.5pt;color:#334155}}
  @page report-landscape{size:A4 landscape;margin:10mm;@bottom-center{content:"صفحة " counter(page) " من " counter(pages);font-family:Cairo,Tahoma,Arial,sans-serif;font-size:8.5pt;color:#334155}}
  *{-webkit-print-color-adjust:exact;print-color-adjust:exact}
  .report-document{border:0;box-shadow:none;padding:0;font-size:9.5pt}
  .report-document[data-wide="true"]{page:report-landscape}
  .report-screen-header{background:#fffdf7!important;border:1px solid #cbd5e1;border-inline-start:4px solid #b45309;padding:10px 14px;margin-bottom:10px;border-radius:8px}
  .report-company{font-size:13pt}
  .report-title{font-size:13.5pt}
  .report-meta{font-size:8.5pt}
  .report-kpis{grid-template-columns:repeat(4,minmax(0,1fr));gap:8px;margin:0 0 12px}
  .report-kpi{background:#ffffff!important;padding:7px 9px;border-radius:8px;break-inside:avoid}
  .report-kpi-label{font-size:8pt;margin-bottom:2px}
  .report-kpi-value{font-size:10.5pt}
  .report-section{break-inside:auto;margin-top:12px;border-radius:8px;border:1px solid #94a3b8}
  .report-section-header{padding:6px 10px;background:#f8fafc!important}
  .report-section-title{font-size:10.5pt}
  .report-table-wrap{display:block;max-height:none;overflow:visible}
  .report-table{font-size:8.5pt;table-layout:auto}
  .report-table thead{display:table-header-group}
  .report-table tfoot{display:table-row-group}
  .report-table tbody tr{break-inside:avoid}
  .report-table th,.report-table td{padding:5px 7px;border-bottom:1px solid #cbd5e1;border-inline-end:1px solid #e2e8f0}
  .report-table thead th{background:#f1f5f9!important;box-shadow:none}
  .report-table tbody tr:nth-child(even){background:#f8fafc!important}
  .report-table thead .report-repeat-heading{display:table-row}
  .report-table thead .report-repeat-heading th{background:#ffffff!important;border:0;border-bottom:1px solid #94a3b8;text-align:right;padding:0 0 5px}
  .report-repeat-meta{display:flex;justify-content:space-between;gap:12px;font-size:8pt;font-weight:700;color:#334155}
  .report-mobile-cards{display:none!important}
  .report-footer{display:block;position:fixed;bottom:0;left:0;right:0;text-align:center;font-size:8pt}
}
`;

function renderPeriod(report: ReportDocumentData) {
  const start = <bdi dir="ltr">{report.periodStart}</bdi>;
  const end = <bdi dir="ltr">{report.periodEnd}</bdi>;
  if (report.type === "DAY_DETAIL") return <>حركة يوم {start}</>;
  if (report.type === "DEBT_AGING") return <>مديونيات العملاء وأرصدتهم حتى {end}</>;
  if (report.type === "EXPENSES") return <>المصروفات من {start} إلى {end}</>;
  if (report.type === "EMPLOYEES") return <>حسابات وعمولات الموظفين من {start} إلى {end}</>;
  switch (report.periodType) {
    case "WEEKLY": return <>من {start} إلى {end}</>;
    case "MONTHLY": return <>شهر <bdi dir="ltr">{report.periodStart.slice(0, 7)}</bdi></>;
    case "YEARLY": return <>عام <bdi dir="ltr">{report.periodStart.slice(0, 4)}</bdi></>;
    case "CUSTOM": return <>من {start} إلى {end}</>;
    default: return <>يوم {start}</>;
  }
}

function formattedValue(value: string | number | boolean | null, format: "currency" | "quantity" | "number" | "text") {
  const content = formatReportCell(value, format);
  return format === "text" ? content : <bdi dir="ltr">{content}</bdi>;
}

function ReportSectionView({
  section,
  report,
  headingLevel,
  index,
}: {
  section: ReportSection;
  report: ReportDocumentData;
  headingLevel: 2 | 3;
  index: number;
}) {
  const visibleRows = report.includeZeroRows
    ? section.rows
    : section.rows.filter((row) => !isZeroReportRow(row, section.columns));
  const activeTotals = report.includeZeroRows
    ? section.totals
    : computeFilteredSectionTotals(visibleRows, section.columns, section.totals);
  const SectionHeading = headingLevel === 2 ? "h2" : "h3";
  const theme = section.theme || SECTION_THEMES[index % SECTION_THEMES.length];

  return (
    <section className="report-section" data-theme={theme}>
      <div className="report-section-header">
        <SectionHeading className="report-section-title">{section.title}</SectionHeading>
        <span className="report-section-count">{formatArabicCount(visibleRows.length, ARABIC_PLURALS.record)}</span>
      </div>
      <div className="report-table-wrap">
        <table className="report-table">
          <caption>{section.title}، {report.title}</caption>
          <thead>
            <tr className="report-repeat-heading">
              <th colSpan={section.columns.length}>
                <div className="report-repeat-meta">
                  <span>{normalizeCompanyName(report.organization.name)} | {report.organization.branch || "جميع الفروع"}</span>
                  <span>{report.title} | <span>{renderPeriod(report)}</span></span>
                </div>
              </th>
            </tr>
            <tr>
              {section.columns.map((column) => <th key={column.key} scope="col">{column.label}</th>)}
            </tr>
          </thead>
          <tbody>
            {visibleRows.map((row) => (
              <tr key={row.id} className={row.warning ? "warning-row" : undefined}>
                {section.columns.map((column, colIndex) => {
                  const value = row.cells[column.key] ?? null;
                  const content = formattedValue(value, column.format);
                  return colIndex === 0 ? (
                    <th key={column.key} scope="row" className={column.format === "text" ? "row-label" : "numeric-cell"}>
                      {content}{row.warning && <span className="warning-text">تحذير: {row.warning}</span>}
                    </th>
                  ) : (
                    <td key={column.key} className={column.format === "text" ? undefined : "numeric-cell"}>{content}</td>
                  );
                })}
              </tr>
            ))}
            {visibleRows.length === 0 && (
              <tr>
                <td colSpan={section.columns.length} style={{ textAlign: "center", padding: "22px", color: "#64748b", fontWeight: 700 }}>
                  لا توجد حركات نشطة أو أرصدة في هذا القسم خلال الفترة المحددة.
                </td>
              </tr>
            )}
          </tbody>
          <tfoot>
            <tr>
              {section.columns.map((column, colIndex) => (
                colIndex === 0
                  ? <th key={column.key} scope="row">الإجمالي</th>
                  : <td key={column.key} className={column.format === "text" ? undefined : "numeric-cell"}>
                    {activeTotals[column.key] == null ? "" : formattedValue(activeTotals[column.key], column.format)}
                  </td>
              ))}
            </tr>
          </tfoot>
        </table>
      </div>
      <div className="report-mobile-cards">
        {visibleRows.map((row) => (
          <article key={row.id} className={`report-mobile-card${row.warning ? " warning-row" : ""}`}>
            <h4 className="report-mobile-name">{String(row.cells[section.columns[0].key] ?? "-")}</h4>
            {row.warning && <p className="warning-text">تحذير: {row.warning}</p>}
            {section.columns.slice(1).map((column) => (
              <div key={column.key} className="report-mobile-field">
                <span className="report-mobile-label">{column.label}</span>
                <span className={`report-mobile-value${column.format === "text" ? "" : " numeric-cell"}`}>
                  {formattedValue(row.cells[column.key] ?? null, column.format)}
                </span>
              </div>
            ))}
          </article>
        ))}
        {visibleRows.length === 0 && <p className="p-4 text-center text-sm font-bold text-slate-500">لا توجد حركات نشطة في هذا القسم.</p>}
        <div className="report-mobile-field report-mobile-total">
          <strong>الإجمالي</strong>
          {section.columns.slice(1).map((column) => activeTotals[column.key] == null ? null : (
            <span key={column.key}><b>{column.label}: </b>{formattedValue(activeTotals[column.key], column.format)}</span>
          ))}
        </div>
      </div>
    </section>
  );
}

export function ReportDocument({ report, headingLevel = 1 }: { report: ReportDocumentData; headingLevel?: 1 | 2 }) {
  const ReportHeading = headingLevel === 1 ? "h1" : "h2";
  const nonEmptySections = report.sections.filter((section) => {
    if (report.includeZeroRows) return true;
    const vis = section.rows.filter((row) => !isZeroReportRow(row, section.columns));
    return vis.length > 0 || report.sections.length === 1;
  });

  return (
    <article className="report-document" data-wide={reportIsWide(nonEmptySections)}>
      <style dangerouslySetInnerHTML={{ __html: reportStyles }} />
      <header className="report-screen-header">
        <div>
          <span className="report-badge">تقرير رسمي معتمد</span>
          <div className="report-company">{normalizeCompanyName(report.organization.name)}</div>
          <div className="report-meta">الفرع: {report.organization.branch || "جميع الفروع"}</div>
          {report.organization.address && <div className="report-meta">{report.organization.address}</div>}
          {report.organization.hotline && <div className="report-meta">هاتف: <bdi dir="ltr">{report.organization.hotline}</bdi></div>}
          {(report.organization.commercialReg || report.organization.taxNumber) && (
            <div className="report-meta">
              {report.organization.commercialReg && <>سجل تجاري: <bdi dir="ltr">{report.organization.commercialReg}</bdi></>}
              {report.organization.commercialReg && report.organization.taxNumber && " | "}
              {report.organization.taxNumber && <>بطاقة ضريبية: <bdi dir="ltr">{report.organization.taxNumber}</bdi></>}
            </div>
          )}
        </div>
        <div>
          <ReportHeading className="report-title">{report.title}</ReportHeading>
          <div className="report-meta">الفترة: {renderPeriod(report)}</div>
          <div className="report-meta">تاريخ الإنشاء: <bdi dir="ltr">{new Intl.DateTimeFormat("ar-EG-u-nu-latn", { dateStyle: "medium", timeStyle: "short" }).format(new Date(report.generatedAt))}</bdi></div>
        </div>
      </header>
      {report.kpis.length > 0 && (
        <div className="report-kpis">
          {report.kpis.map((kpi, idx) => (
            <div key={kpi.label} className="report-kpi" data-accent={idx % 6}>
              <span className="report-kpi-label">{kpi.label}</span>
              <strong className="report-kpi-value"><bdi dir="ltr">{formatReportCell(kpi.value, kpi.format || "text")}</bdi></strong>
            </div>
          ))}
        </div>
      )}
      {nonEmptySections.map((section, idx) => (
        <ReportSectionView key={section.title} section={section} report={report} headingLevel={headingLevel === 1 ? 2 : 3} index={idx} />
      ))}
      <footer className="report-footer" aria-hidden="true" />
    </article>
  );
}