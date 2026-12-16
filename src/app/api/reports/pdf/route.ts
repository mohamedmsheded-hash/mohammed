import chromium from "@sparticuz/chromium";
import puppeteer from "puppeteer-core";
import { hasPermission, getAuthenticatedProfile } from "@/lib/supabase/auth";
import { reportDocumentSchema, reportIsWide } from "@/lib/reports";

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

    const origin = new URL(request.url).origin;
    const printUrl = new URL("/reports/print", origin);
    printUrl.search = new URLSearchParams({
      type: report.type,
      start: report.periodStart,
      end: report.periodEnd,
      requestId: crypto.randomUUID(),
      source: "pdf",
    }).toString();
    browser = await puppeteer.launch({
      args: chromium.args,
      defaultViewport: { width: 1440, height: 1000 },
      executablePath: await chromium.executablePath(),
      headless: true,
    });

    const page = await browser.newPage();
    const cookie = request.headers.get("cookie");
    if (cookie) await page.setExtraHTTPHeaders({ cookie });
    await page.evaluateOnNewDocument((snapshot) => {
      Object.assign(window, { __REPORT_DOCUMENT__: snapshot });
    }, report);
    const pageResponse = await page.goto(printUrl.toString(), { waitUntil: "domcontentloaded", timeout: 20000 });
    if (pageResponse && pageResponse.status() >= 400) throw new Error("تعذر فتح صفحة التقرير للطباعة.");
    if (page.url().includes("/login")) throw new Error("يجب تسجيل الدخول أولًا");
    await page.waitForFunction(() => document.documentElement.dataset.reportReady === "true", { timeout: 20000 });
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