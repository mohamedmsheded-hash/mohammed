"use client";

import { useEffect, useState } from "react";
import { Printer } from "lucide-react";
import { ReportDocument } from "@/components/reports/report-document";
import { reportDocumentSchema, type ReportDocumentData } from "@/lib/reports";

type PrintState = { status: "waiting" | "ready" | "error"; message?: string };

declare global {
  interface Window {
    __REPORT_DOCUMENT__?: unknown;
  }
}

export default function ReportPrintPage() {
  const [report, setReport] = useState<ReportDocumentData | null>(null);
  const [printState, setPrintState] = useState<PrintState>({ status: "waiting" });
  const [retryNonce, setRetryNonce] = useState(0);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const requestId = params.get("requestId");
    const source = params.get("source");
    const validateSnapshot = (candidate: unknown) => {
      const parsed = reportDocumentSchema.safeParse(candidate);
      const matchesQuery = parsed.success
        && parsed.data.type === params.get("type")
        && parsed.data.periodStart === params.get("start")
        && parsed.data.periodEnd === params.get("end");
      if (!parsed.success || !matchesQuery) {
        setPrintState({ status: "error", message: "تعذر مطابقة التقرير المطلوب. أغلق الصفحة وأعد فتح الطباعة من التقرير." });
        document.documentElement.dataset.reportReady = "error";
        return;
      }

      setReport(parsed.data);
      document.title = parsed.data.title;
      setPrintState({ status: "ready" });
    };

    if (source === "pdf" && window.__REPORT_DOCUMENT__) {
      validateSnapshot(window.__REPORT_DOCUMENT__);
      return;
    }
    if (!requestId) {
      setPrintState({ status: "error", message: "معرف التقرير مفقود في الرابط. أعد فتح الطباعة من صفحة التقرير." });
      document.documentElement.dataset.reportReady = "error";
      return;
    }

    let cancelled = false;
    void fetch(`/api/reports/document?requestId=${encodeURIComponent(requestId)}`, { cache: "no-store" })
      .then(async (response) => {
        const body = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(body.error || "تعذر تحميل نسخة التقرير المحفوظة.");
        if (cancelled) return;
        validateSnapshot(body.report);
      })
      .catch((error) => {
        if (cancelled) return;
        setPrintState({ status: "error", message: error instanceof Error ? error.message : "تعذر تحميل نسخة التقرير." });
        document.documentElement.dataset.reportReady = "error";
      });

    return () => { cancelled = true; };
  }, [retryNonce]);

  useEffect(() => {
    if (report) document.documentElement.dataset.reportReady = "true";
  }, [report]);

  const handlePrint = async () => {
    if (!report) return;
    if (document.fonts?.ready) await document.fonts.ready;
    window.print();
  };

  return (
    <main className="min-h-screen bg-white p-3 text-right sm:p-6" dir="rtl">
      <div className="print-route-controls mb-4 flex justify-start">
        <button
          type="button"
          onClick={handlePrint}
          disabled={printState.status !== "ready"}
          className="inline-flex min-h-10 items-center gap-2 border border-[#713711] bg-[#713711] px-4 py-2 font-bold text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#172334] disabled:cursor-not-allowed disabled:opacity-50"
        >
          <Printer className="h-4 w-4" aria-hidden="true" />
          طباعة
        </button>
      </div>
      {report ? <ReportDocument report={report} /> : (
        <div role={printState.status === "error" ? "alert" : "status"} aria-live="polite" className="space-y-3 text-sm font-bold text-[#374151]">
          <p>{printState.message || "جاري تحميل نسخة التقرير المحفوظة..."}</p>
          {printState.status === "error" && (
            <button type="button" onClick={() => setRetryNonce((value) => value + 1)} className="min-h-10 border border-[#713711] px-4 py-2 font-bold text-[#713711]">
              إعادة المحاولة
            </button>
          )}
        </div>
      )}
      <style>{`@media print{.print-route-controls{display:none!important}main{padding:0!important;min-height:0!important}}`}</style>
    </main>
  );
}