"use client";

import { AlertCircle, CheckCircle2, X } from "lucide-react";

interface SuccessToastProps {
  message: string;
  tone?: "success" | "error";
  onClose: () => void;
}

export function SuccessToast({ message, tone = "success", onClose }: SuccessToastProps) {
  const isError = tone === "error";
  return (
    <div
      role={isError ? undefined : "status"}
      aria-live={isError ? undefined : "polite"}
      className="fixed top-[86px] left-1/2 z-[60] w-[min(92vw,460px)] -translate-x-1/2 animate-[toast-in_220ms_ease-out]"
    >
      <div className={`flex items-start gap-3 rounded-xl border px-4 py-3 shadow-[0_12px_30px_rgba(25,42,65,0.16)] ${isError ? "border-rose-200 bg-rose-50 text-rose-900" : "border-emerald-200 bg-emerald-50 text-emerald-900"}`}>
        {isError ? <AlertCircle aria-hidden="true" className="mt-0.5 h-5 w-5 shrink-0 text-rose-700" /> : <CheckCircle2 aria-hidden="true" className="mt-0.5 h-5 w-5 shrink-0 text-emerald-700" />}
        <p aria-hidden={isError} className="flex-1 text-xs font-bold leading-6">{message}</p>
        <button
          type="button"
          onClick={onClose}
          className={`grid h-11 w-11 shrink-0 place-items-center rounded-md transition-colors focus-visible:outline-none focus-visible:ring-2 ${isError ? "text-rose-700 hover:bg-rose-100 focus-visible:ring-rose-600" : "text-emerald-700 hover:bg-emerald-100 focus-visible:ring-emerald-600"}`}
          aria-label={isError ? "إغلاق رسالة الخطأ" : "إغلاق رسالة النجاح"}
          title="إغلاق"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
}
