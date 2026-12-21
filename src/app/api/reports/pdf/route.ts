import chromium from "@sparticuz/chromium";
import puppeteer from "puppeteer-core";
import { hasPermission, getAuthenticatedProfile } from "@/lib/supabase/auth";
import { reportDocumentSchema, reportIsWide } from "@/lib/reports";
import { renderReportHtml } from "@/lib/report-html";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function POST(request: Request) {
  let browser: Awaited<ReturnType<typeof puppeteer.launch>> | undefined;

  try {
    const { profile } = await getAuthenticatedProfile();
    const body = await request.text();
    if (new TextEncoder().encode(body).byteLength > 15 * 1024 * 1024) {
      return Response.json({ error: "حجم التقرير أكبر من الحد المسموح." }, { status: 413 });
    }

    const report = reportDocumentSchema.parse(JSON.parse(body));
    const allowed = report.type === "DEBT_AGING"
      ? hasPermission(profile, "reports_view_debts")
      : report.type === "INVENTORY_AUDIT"
        ? hasPermission(profile, "reports_view_profit")
        : report.type === "EXPENSES"
          ? hasPermission(profile, "finance_payment") || profile.permissions_json.page_reports_view !== false
          : report.type === "EMPLOYEES"
            ? hasPermission(profile, "admin_manage_users") || profile.permissions_json.page_reports_view !== false
            : profile.role_code === "ADMIN" || profile.permissions_json.page_reports_view !== false;
    if (!allowed) return Response.json({ error: "ليس لديك صلاحية تنزيل هذا التقرير." }, { status: 403 });

    browser = await puppeteer.launch({
      args: chromium.args,
      defaultViewport: { width: 1440, height: 1000 },
      executablePath: await chromium.executablePath(),
      headless: true,
    });

    const page = await browser.newPage();
    await page.setContent(renderReportHtml(report), { waitUntil: "domcontentloaded" });
    await page.emulateMediaType("print");
    const pdf = await page.pdf({
      format: "A4",
      landscape: reportIsWide(report.sections),
      printBackground: true,
      preferCSSPageSize: true,
      margin: { top: "10mm", right: "10mm", bottom: "10mm", left: "10mm" },
    });

    const pdfBody = pdf.buffer.slice(pdf.byteOffset, pdf.byteOffset + pdf.byteLength) as ArrayBuffer;
    return new Response(pdfBody, {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(`${report.fileName}.pdf`)}`,
        "Cache-Control": "private, no-store",
      },
    });
  } catch (error) {
    console.error("Report PDF generation failed", error);
    const message = error instanceof Error ? error.message : "تعذر إنشاء ملف PDF.";
    const status = message.includes("يجب تسجيل الدخول") ? 401 : 400;
    return Response.json({ error: status === 401 ? message : "تعذر إنشاء ملف PDF. أعد المحاولة بعد تحديث التقرير." }, { status });
  } finally {
    await browser?.close();
  }
}