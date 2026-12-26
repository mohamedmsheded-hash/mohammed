"use client";

import { useEffect, useState } from "react";
import { CalendarDays, Camera, Check, Clock3, QrCode, RefreshCw, ShieldCheck } from "lucide-react";
import { AppShell } from "@/components/layout/app-shell";
import { BarcodeScanner } from "@/components/ui/barcode-scanner";
import { Button } from "@/components/ui/button";
import { QrCodeSvg } from "@/components/ui/qr-code";
import { SuccessToast } from "@/components/ui/success-toast";
import { formatEmployeeDisplayName } from "@/lib/arabic";
import {
  getAttendanceData,
  registerEmployeeQrAttendance,
  registerManualAttendanceAction,
} from "@/server/actions/attendance";

const employeeQrPrefix = "SHADEED-EMPLOYEE:";
type AttendanceData = Awaited<ReturnType<typeof getAttendanceData>>;
type AttendanceEvent = "CHECK_IN" | "CHECK_OUT";

function eventLabel(event: AttendanceEvent) {
  return event === "CHECK_IN" ? "حضور" : "انصراف";
}

function formatTime(value: string, timezone: string) {
  return new Intl.DateTimeFormat("ar-EG-u-nu-latn", {
    timeZone: timezone,
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(value));
}

function displayEmployeeName(name: string | null | undefined) {
  const value = name?.trim();
  return value && !/^[a-z0-9._-]+$/i.test(value) ? value : "بك";
}

export default function AttendancePage() {
  const [data, setData] = useState<AttendanceData | null>(null);
  const [selectedDate, setSelectedDate] = useState("");
  const [scanEvent, setScanEvent] = useState<AttendanceEvent | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [manualEmpId, setManualEmpId] = useState("");
  const [manualCode, setManualCode] = useState("");
  const [manualFeedback, setManualFeedback] = useState<{ tone: "success" | "error"; text: string } | null>(null);

  const handleManualAttendance = async (eventType: AttendanceEvent, targetId?: string) => {
    setSaving(true);
    setError("");
    setManualFeedback(null);
    const pendingText = `جارٍ تسجيل ${eventLabel(eventType)} يدوياً...`;
    setNotice(pendingText);
    try {
      const result = await registerManualAttendanceAction({
        eventType,
        targetEmployeeId: targetId || undefined,
      });
      if (!result.success) {
        setNotice("");
        setError(result.error);
        setManualFeedback({ tone: "error", text: result.error });
        return;
      }
      const empName = result.data.employee_name || displayEmployeeName(data?.employeeName);
      const timeText = formatTime(result.data.recorded_at, data?.timezone || "Africa/Cairo");
      const successText = `تم تسجيل ${eventLabel(result.data.event_type as AttendanceEvent)} للموظف «${empName}» الساعة ${timeText}.`;
      setNotice(successText);
      setManualFeedback({ tone: "success", text: successText });
      await loadData(data?.today || selectedDate || undefined);
    } catch (reason) {
      const errText = reason instanceof Error ? reason.message : "تعذر تسجيل الحضور يدوياً";
      setNotice("");
      setError(errText);
      setManualFeedback({ tone: "error", text: errText });
    } finally {
      setSaving(false);
    }
  };

  const loadData = async (date?: string) => {
    setLoading(true);
    try {
      const next = await getAttendanceData(date);
      setData(next);
      setSelectedDate(next.selectedDate);
      setError("");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "تعذر تحميل بيانات الحضور");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { void loadData(); }, []);

  const handleScan = async (value: string, eventType: AttendanceEvent) => {
    setScanEvent(null);
    setNotice("");
    const isEmployeeQr = value.startsWith(employeeQrPrefix);
    if (!isEmployeeQr) {
      setError("امسح QR الموظف لتسجيل الحركة");
      return;
    }
    setSaving(true);
    setError("");
    setNotice(`جارٍ تسجيل ${eventLabel(eventType)}...`);
    try {
      const result = await registerEmployeeQrAttendance(value.slice(employeeQrPrefix.length), eventType);
      if (!result.success) {
        setNotice("");
        setError(result.error);
        return;
      }
      setNotice(`تم تسجيل ${eventLabel(result.data.event_type as AttendanceEvent)} ${formatTime(result.data.recorded_at, data?.timezone || "Africa/Cairo")}`);
      await loadData(data?.today || selectedDate || undefined);
    } catch (reason) {
      setNotice("");
      setError(reason instanceof Error ? reason.message : "تعذر تسجيل الحضور");
    } finally {
      setSaving(false);
    }
  };

  const handleDateChange = async (date: string) => {
    setSelectedDate(date);
    await loadData(date);
  };

  const latestOwnEvent = data?.ownRecords.at(-1)?.event_type as AttendanceEvent | undefined;
  const checkIns = data?.records.filter((record) => record.event_type === "CHECK_IN").length || 0;
  const checkOuts = data?.records.filter((record) => record.event_type === "CHECK_OUT").length || 0;

  return (
    <AppShell breadcrumbs={[{ label: "الرئيسية", href: "/" }, { label: "الحضور والانصراف" }]}>
      {(error || notice) && (
        <SuccessToast
          message={error || notice}
          tone={error ? "error" : "success"}
          onClose={() => { setError(""); setNotice(""); }}
        />
      )}
      <div className="space-y-6">
        <header className="flex flex-col gap-3 border-b border-gray-200 pb-5 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <div className="flex items-center gap-2 text-orange-700"><Clock3 className="h-5 w-5" /><span className="text-xs font-bold">سجل الموظفين</span></div>
            <h1 className="mt-2 text-2xl font-extrabold text-gray-950">الحضور والانصراف</h1>
            <p className="mt-1 text-sm text-gray-600">{data ? `مرحباً ${displayEmployeeName(data.employeeName)}` : "جارٍ تحميل السجل..."}</p>
          </div>
          <Button variant="outline" onClick={() => void loadData(selectedDate || undefined)} disabled={loading}>
            <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />تحديث السجل
          </Button>
        </header>

        {(error || notice) && <div role={error ? "alert" : "status"} className={`flex items-center gap-2 rounded-lg border px-4 py-3 text-sm ${error ? "border-rose-200 bg-rose-50 text-rose-800" : "border-emerald-200 bg-emerald-50 text-emerald-800"}`}>
          {error ? <ShieldCheck className="h-4 w-4 shrink-0" /> : <Check className="h-4 w-4 shrink-0" />}{error || notice}
        </div>}

        {data && <>
          <section className="grid gap-6 lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)]">
            <div className="border-b border-gray-200 pb-6 lg:border-b-0 lg:border-l lg:pl-6">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <h2 className="font-bold text-gray-900">تسجيلك اليوم</h2>
                  <p className="mt-1 text-xs text-gray-500">{!data.canRegisterAttendance ? "يمكنك عرض سجل حضورك فقط." : latestOwnEvent === "CHECK_IN" ? "تم تسجيل الحضور. اختر تسجيل الانصراف عند المغادرة." : latestOwnEvent === "CHECK_OUT" ? "اكتمل تسجيل الحضور والانصراف لهذا اليوم." : "اختر نوع الحركة ثم امسح QR بطاقتك."}</p>
                </div>
                <span className="shrink-0 rounded-md bg-gray-100 px-2.5 py-1 text-xs font-bold text-gray-700">{data.today}</span>
              </div>
              {data.canRegisterAttendance && <div className="mt-5 space-y-3">
                <div className="flex flex-col gap-2 sm:flex-row">
                  <Button onClick={() => { setError(""); setScanEvent("CHECK_IN"); }} disabled={saving}><Camera className="h-4 w-4" />تسجيل حضور (كاميرا)</Button>
                  <Button variant="outline" onClick={() => { setError(""); setScanEvent("CHECK_OUT"); }} disabled={saving}><Camera className="h-4 w-4" />تسجيل انصراف (كاميرا)</Button>
                </div>
                <div className="rounded-lg border border-gray-200 bg-gray-50 p-3 text-xs space-y-2">
                  <p className="font-bold text-gray-800">بديل يدوي (عند تعذر الكاميرا):</p>
                  <div className="flex flex-wrap gap-2">
                    <Button type="button" size="sm" variant="secondary" disabled={saving} onClick={() => void handleManualAttendance("CHECK_IN")}>
                      تسجيل حضور يدوي
                    </Button>
                    <Button type="button" size="sm" variant="outline" disabled={saving} onClick={() => void handleManualAttendance("CHECK_OUT")}>
                      تسجيل انصراف يدوي
                    </Button>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <input
                      type="text"
                      value={manualCode}
                      onChange={(e) => setManualCode(e.target.value)}
                      placeholder="أو الصق كود البطاقة SHADEED-EMPLOYEE:..."
                      className="h-8 flex-1 min-w-[200px] rounded border border-gray-300 bg-white px-2.5 text-xs"
                    />
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={saving || !manualCode.trim()}
                      onClick={() => {
                        const clean = manualCode.trim();
                        const id = clean.startsWith(employeeQrPrefix) ? clean.slice(employeeQrPrefix.length) : clean;
                        void handleManualAttendance(latestOwnEvent === "CHECK_IN" ? "CHECK_OUT" : "CHECK_IN", id);
                        setManualCode("");
                      }}
                    >
                      تنفيذ بالكود
                    </Button>
                  </div>
                </div>
              </div>}
              {data.canRegisterAttendance && <div className="mt-5 flex items-center gap-4 border-t border-gray-100 pt-4">
                <div className="shrink-0 border border-gray-200 bg-white p-2">
                  <QrCodeSvg value={`${employeeQrPrefix}${data.employeeId}`} size={132} title={`QR الموظف ${data.employeeName}`} />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-gray-900">بطاقتك الرقمية</h3>
                  <p className="mt-1 text-xs text-gray-500">اعرض الرمز من هاتفك لمسحه عند تسجيل الحركة.</p>
                </div>
              </div>}
              <div className="mt-5 divide-y divide-gray-100 border-y border-gray-200">
                {data.ownRecords.length === 0 ? <p className="py-4 text-sm text-gray-500">لا يوجد تسجيل لهذا اليوم.</p> : data.ownRecords.map((record) => (
                  <div key={record.id} className="flex items-center justify-between gap-3 py-3 text-sm">
                    <span className={`font-bold ${record.event_type === "CHECK_IN" ? "text-emerald-700" : "text-blue-700"}`}>{eventLabel(record.event_type as AttendanceEvent)}</span>
                    <time dir="auto" className="text-gray-600">{formatTime(record.recorded_at, data.timezone)}</time>
                  </div>
                ))}
              </div>
            </div>

          </section>

          {data.canManage && <section>
            <div className="mb-4 rounded-xl border border-gray-200 bg-gray-50 p-4 text-xs space-y-2">
              <strong className="block text-gray-900">تسجيل حضور / انصراف إداري لموظف (بدون كاميرا):</strong>
              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={manualEmpId}
                  onChange={(e) => setManualEmpId(e.target.value)}
                  className="h-9 min-w-[220px] rounded-lg border border-gray-300 bg-white px-3 font-bold"
                >
                  <option value="">اختر الموظف...</option>
                  {(data.employees || []).map((emp) => {
                    const empLabel = formatEmployeeDisplayName({
                      fullName: emp.full_name,
                      roleCode: emp.role_code,
                      jobTitle: emp.job_title,
                      fallbackArabicName: data.adminDisplayName,
                      includeHandleHint: true,
                    });
                    return (
                      <option key={emp.id} value={emp.id}>
                        {empLabel.primary}{empLabel.secondary ? ` (${empLabel.secondary})` : ""}
                      </option>
                    );
                  })}
                </select>
                <Button type="button" size="sm" disabled={saving || !manualEmpId} onClick={() => void handleManualAttendance("CHECK_IN", manualEmpId)}>
                  تسجيل حضور للموظف
                </Button>
                <Button type="button" size="sm" variant="outline" disabled={saving || !manualEmpId} onClick={() => void handleManualAttendance("CHECK_OUT", manualEmpId)}>
                  تسجيل انصراف للموظف
                </Button>
              </div>
              {manualFeedback && (
                <p
                  role={manualFeedback.tone === "error" ? "alert" : "status"}
                  className={`mt-2 rounded-lg border px-3 py-2 text-xs font-bold ${
                    manualFeedback.tone === "error"
                      ? "border-rose-200 bg-rose-50 text-rose-800"
                      : "border-emerald-200 bg-emerald-50 text-emerald-800"
                  }`}
                >
                  {manualFeedback.text}
                </p>
              )}
            </div>
            <div className="flex flex-col gap-3 border-y border-gray-200 py-4 sm:flex-row sm:items-end sm:justify-between">
              <div><h2 className="font-bold text-gray-900">حركة الموظفين</h2><p className="mt-1 text-xs text-gray-500">{checkIns} حضور · {checkOuts} انصراف</p></div>
              <label className="flex items-center gap-2 text-xs font-bold text-gray-700"><CalendarDays className="h-4 w-4" />التاريخ
                <input type="date" value={selectedDate} max={data.today} onChange={(event) => void handleDateChange(event.target.value)} className="rounded-md border border-gray-300 px-2.5 py-2 text-sm font-normal" />
              </label>
            </div>
            <div className="divide-y divide-gray-100 md:hidden">
              {loading ? <p className="py-8 text-center text-xs text-gray-500">جارٍ تحميل السجل...</p> : data.records.length === 0 ? <p className="py-8 text-center text-xs text-gray-500">لا توجد حركات في هذا التاريخ.</p> : data.records.map((record) => (
                <article key={record.id} className="py-3 flex items-center justify-between gap-2 text-xs">
                  <div className="min-w-0">
                    <div className="font-semibold text-gray-900 truncate">{record.employee_name}</div>
                    <div className="text-[11px] text-gray-500 truncate">{record.branch_name}</div>
                  </div>
                  <div className="text-left shrink-0">
                    <div className={`font-bold ${record.event_type === "CHECK_IN" ? "text-emerald-700" : "text-blue-700"}`}>{eventLabel(record.event_type)}</div>
                    <div dir="auto" className="text-[11px] text-gray-600">{formatTime(record.recorded_at, data.timezone)}</div>
                  </div>
                </article>
              ))}
            </div>
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full min-w-[560px] text-right text-sm">
                <thead className="border-b border-gray-200 text-xs text-gray-500"><tr><th className="py-3 pl-3">الموظف</th><th className="py-3 pl-3">الفرع</th><th className="py-3 pl-3">الحركة</th><th className="py-3">الوقت</th></tr></thead>
                <tbody className="divide-y divide-gray-100">
                  {loading ? <tr><td colSpan={4} className="py-8 text-center text-gray-500">جارٍ تحميل السجل...</td></tr> : data.records.length === 0 ? <tr><td colSpan={4} className="py-8 text-center text-gray-500">لا توجد حركات في هذا التاريخ.</td></tr> : data.records.map((record) => <tr key={record.id}>
                    <td className="py-3 pl-3 font-semibold text-gray-900">{record.employee_name}</td><td className="py-3 pl-3 text-gray-600">{record.branch_name}</td>
                    <td className={`py-3 pl-3 font-bold ${record.event_type === "CHECK_IN" ? "text-emerald-700" : "text-blue-700"}`}>{eventLabel(record.event_type)}</td><td dir="auto" className="py-3 text-gray-600">{formatTime(record.recorded_at, data.timezone)}</td>
                  </tr>)}
                </tbody>
              </table>
            </div>
          </section>}
        </>}
      </div>

      {scanEvent && <BarcodeScanner
        formats={["qr_code"]}
        title={scanEvent === "CHECK_IN" ? "مسح QR لتسجيل الحضور" : "مسح QR لتسجيل الانصراف"}
        onClose={() => setScanEvent(null)}
        onDetected={(value) => void handleScan(value, scanEvent)}
      />}
    </AppShell>
  );
}