"use client";

import React, { useState } from "react";
import * as XLSX from "xlsx";
import {
  FileSpreadsheet,
  UploadCloud,
  CheckCircle2,
  AlertTriangle,
  Download,
  FileCheck,
  ShieldCheck,
  Play,
  ArrowRight,
  RefreshCw,
  XCircle,
} from "lucide-react";
import { AppShell } from "@/components/layout/app-shell";
import { createClient } from "@/lib/supabase/client";
import { StatCard } from "@/components/ui/stat-card";
import { Button } from "@/components/ui/button";
import { StatusBadge } from "@/components/ui/status-badge";
import {
  simulateProductsDryRunAction,
  simulateOpeningStockDryRunAction,
  importProductsAction,
  importOpeningStockAction,
  getProductsTemplateBase64,
  getOpeningStockTemplateBase64,
  getCustomersTemplateBase64,
} from "@/server/actions/excel";

export default function ExcelCenterPage() {
  const [activeTab, setActiveTab] = useState<"IMPORT" | "TEMPLATES" | "HISTORY">("IMPORT");
  const [importType, setImportType] = useState<"PRODUCTS" | "OPENING_STOCK">("PRODUCTS");
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [isProcessing, setIsProcessing] = useState(false);
  const [dryRunResult, setDryRunResult] = useState<any | null>(null);
  const [importCommitted, setImportCommitted] = useState(false);
  const [banner, setBanner] = useState<{ type: "success" | "error"; message: string; details?: string[] } | null>(null);

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files[0]) {
      const file = e.target.files[0];
      if (file.size > 15 * 1024 * 1024) {
        alert("الحد الأقصى لحجم الملف هو 15 ميجابايت");
        e.target.value = "";
        return;
      }
      setSelectedFile(file);
      setDryRunResult(null);
      setImportCommitted(false);
      setBanner(null);
    }
  };

  const handleRunDryRun = async () => {
    if (!selectedFile) {
      setBanner({ type: "error", message: "يرجى اختيار ملف Excel أو CSV أولاً." });
      return;
    }

    setIsProcessing(true);
    setBanner(null);
    try {
      const buffer = await selectedFile.arrayBuffer();
      const isCsv = selectedFile.name.toLowerCase().endsWith(".csv");
      const wb = isCsv
        ? XLSX.read(new TextDecoder("utf-8").decode(buffer).replace(/^\uFEFF/, ""), { type: "string" })
        : XLSX.read(new Uint8Array(buffer), { type: "array" });
      const firstSheetName = wb.SheetNames[0];
      const worksheet = wb.Sheets[firstSheetName];
      const rawRows = XLSX.utils.sheet_to_json(worksheet);

      const result = importType === "OPENING_STOCK"
        ? await simulateOpeningStockDryRunAction(rawRows)
        : await simulateProductsDryRunAction(rawRows);
      setDryRunResult(result);
    } catch (err: any) {
      setBanner({ type: "error", message: `خطأ في قراءة ملف Excel أو CSV: ${err?.message || "تنسيق غير مدعوم"}` });
    } finally {
      setIsProcessing(false);
    }
  };

  const handleCommitImport = async () => {
    if (!dryRunResult || dryRunResult.validCount === 0) {
      setBanner({ type: "error", message: "لا توجد صفوف صالحة للترحيل." });
      return;
    }

    setIsProcessing(true);
    setBanner(null);
    try {
      if (importType === "OPENING_STOCK") {
        const result = await importOpeningStockAction(dryRunResult.validRows);
        if (!result.success) {
          setBanner({ type: "error", message: result.message });
          return;
        }
        setImportCommitted(true);
        setBanner({
          type: "success",
          message: result.message || `تم ترحيل ${result.postedCount} رصيد افتتاحي بنجاح.`,
          details: result.mappingErrors,
        });
      } else {
        const result = await importProductsAction(dryRunResult.validRows);
        if (!result.success) {
          setBanner({ type: "error", message: result.message });
          return;
        }
        setImportCommitted(true);
        setBanner({
          type: "success",
          message: result.message || `تم استيراد ${result.importedCount} صنف بنجاح.`,
          details: result.mappingErrors,
        });
      }
    } catch (err: any) {
      setBanner({ type: "error", message: err?.message || "فشل الاستيراد." });
    } finally {
      setIsProcessing(false);
    }
  };

  const downloadBase64Xlsx = (base64: string, filename: string) => {
    const binary = window.atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    const blob = new Blob([bytes], {
      type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    link.style.display = "none";
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const handleDownloadTemplate = async () => {
    try {
      setBanner(null);
      const base64 = await getProductsTemplateBase64();
      downloadBase64Xlsx(base64, "قالب_استيراد_المنتجات_مخازن.xlsx");
      setBanner({ type: "success", message: "تم تنزيل قالب دليل الأصناف والأسعار (XLSX) بنجاح." });
    } catch (err: any) {
      setBanner({ type: "error", message: `فشل تحميل القالب: ${err?.message || "خطأ غير متوقع"}` });
    }
  };

  const handleDownloadOpeningTemplate = async () => {
    try {
      setBanner(null);
      const base64 = await getOpeningStockTemplateBase64();
      downloadBase64Xlsx(base64, "قالب_الارصدة_الافتتاحية.xlsx");
      setBanner({ type: "success", message: "تم تنزيل قالب الأرصدة الافتتاحية (XLSX) بنجاح." });
    } catch (err: any) {
      setBanner({ type: "error", message: `فشل تحميل القالب: ${err?.message || "خطأ غير متوقع"}` });
    }
  };

  const handleDownloadCustomersTemplate = async () => {
    try {
      setBanner(null);
      const base64 = await getCustomersTemplateBase64();
      downloadBase64Xlsx(base64, "قالب_العملاء.xlsx");
      setBanner({ type: "success", message: "تم تنزيل قالب العملاء والمديونيات (XLSX) بنجاح." });
    } catch (err: any) {
      setBanner({ type: "error", message: `فشل تحميل القالب: ${err?.message || "خطأ غير متوقع"}` });
    }
  };

  const handleExportLiveProducts = async () => {
    try {
      setBanner(null);
      const supabase = createClient();
      const [{ data: prods, error: prodErr }, { data: whs }, { data: bals }] = await Promise.all([
        supabase.from("products").select("id,code,name_ar,current_sale_price,wholesale_price,vip_price,replacement_cost,is_active,category:product_categories(name_ar),unit:units(name_ar)").order("name_ar").limit(1000),
        supabase.from("warehouses").select("id,name_ar").eq("is_active", true).order("name_ar"),
        supabase.from("stock_balances").select("product_id,warehouse_id,balance"),
      ]);
      if (prodErr) throw prodErr;
      const balMap = new Map<string, number>();
      (bals || []).forEach((b: any) => balMap.set(`${b.product_id}::${b.warehouse_id}`, Number(b.balance || 0)));
      const exportRows = (prods || []).map((p: any) => {
        const row: Record<string, any> = {
          "كود الصنف": p.code,
          "اسم الصنف": p.name_ar,
          "التصنيف": p.category?.name_ar || "-",
          "الوحدة": p.unit?.name_ar || "-",
          "سعر القطاعي": Number(p.current_sale_price || 0),
          "سعر الجملة": Number(p.wholesale_price || p.current_sale_price || 0),
          "سعر VIP": Number(p.vip_price || p.current_sale_price || 0),
          "تكلفة التوريد": Number(p.replacement_cost || 0),
        };
        (whs || []).forEach((w: any) => {
          row[`رصيد ${w.name_ar}`] = balMap.get(`${p.id}::${w.id}`) || 0;
        });
        row["الحالة"] = p.is_active === false ? "موقوف" : "نشط";
        return row;
      });
      const wb = XLSX.utils.book_new();
      const ws = XLSX.utils.json_to_sheet(exportRows);
      XLSX.utils.book_append_sheet(wb, ws, "دليل الأصناف");
      XLSX.writeFile(wb, `دليل_الأصناف_الحي_${new Date().toISOString().slice(0, 10)}.xlsx`);
      setBanner({ type: "success", message: `تم تصدير ${exportRows.length} صنف من البيانات الحية بنجاح.` });
    } catch (err: any) {
      setBanner({ type: "error", message: `تعذر تصدير دليل الأصناف: ${err?.message || "خطأ غير متوقع"}` });
    }
  };

  const handleDownloadSelectedTemplate = () => {
    if (importType === "OPENING_STOCK") {
      void handleDownloadOpeningTemplate();
    } else {
      void handleDownloadTemplate();
    }
  };

  return (
    <AppShell title="مركز Excel" breadcrumb="العمليات / مركز Excel">
      {/* Header Actions */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 mb-6">
        <div>
          <h1 className="text-xl md:text-2xl font-extrabold text-foreground tracking-tight">
            مركز معالجة ملفات Excel الآمن
          </h1>
          <p className="text-muted text-xs mt-1">
            استيراد وتحديث البيانات، فحص ومعاينة مسبقة للملف، والتأكد من صحة وسلامة البيانات قبل حفظها.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="default" size="default" onClick={handleDownloadSelectedTemplate}>
            <Download className="w-4 h-4" />
            <span>تنزيل القوالب المعتمدة</span>
          </Button>
        </div>
      </div>

      {/* Security Rule Card */}
      <div className="mb-6 p-4 bg-brand-soft border border-[#ffe2ce] rounded-card flex items-start gap-3 text-xs">
        <ShieldCheck className="w-5 h-5 text-brand flex-shrink-0 mt-0.5" />
        <div className="text-foreground leading-relaxed">
          <strong className="text-brand-dark block font-bold mb-0.5">
            ضوابط الاستيراد الآمن:
          </strong>
          مفيش أي بيانات بتنزل على السيستم مباشرة إلا بعد مطابقة الأعمدة، كشف التكرار، وعرض معاينة تجريبية للأصناف عشان تراجعها وتعتمدها بنفسك بدون أي أخطاء.
        </div>
      </div>

      {banner && (
        <div
          role={banner.type === "error" ? "alert" : "status"}
          className={`mb-6 rounded-card border p-4 text-xs font-bold ${
            banner.type === "error"
              ? "border-rose-200 bg-rose-50 text-rose-800"
              : "border-emerald-200 bg-emerald-50 text-emerald-800"
          }`}
        >
          <p>{banner.message}</p>
          {banner.details && banner.details.length > 0 && (
            <ul className="mt-2 list-disc pr-5 font-normal">
              {banner.details.slice(0, 10).map((d, i) => <li key={i}>{d}</li>)}
            </ul>
          )}
        </div>
      )}

      {/* Tabs */}
      <div className="flex items-center gap-2 mb-6">
        <button
          onClick={() => setActiveTab("IMPORT")}
          className={`px-4 py-2 rounded-element text-xs font-bold transition-colors ${
            activeTab === "IMPORT"
              ? "bg-brand text-white shadow-btn"
              : "bg-surface text-muted hover:text-foreground border border-border"
          }`}
        >
          معالج الاستيراد الذكي
        </button>
        <button
          onClick={() => setActiveTab("TEMPLATES")}
          className={`px-4 py-2 rounded-element text-xs font-bold transition-colors ${
            activeTab === "TEMPLATES"
              ? "bg-brand text-white shadow-btn"
              : "bg-surface text-muted hover:text-foreground border border-border"
          }`}
        >
          نماذج وقوالب التصدير
        </button>
      </div>

      {/* Tab 1: Import Wizard */}
      {activeTab === "IMPORT" && (
        <div className="space-y-6">
          {/* Step 1 & 2: Entity Selection & File Upload */}
          <div className="bg-surface border border-border rounded-card p-6 shadow-card">
            <h2 className="text-sm font-extrabold text-foreground mb-4 pb-2 border-b border-border">
              الخطوة 1: اختيار نوع البيانات وملف Excel
            </h2>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
              <div>
                <label className="block text-xs font-bold text-foreground mb-1.5">
                  البيانات المراد استيرادها
                </label>
                <select
                  value={importType}
                  onChange={(e) => {
                    setImportType(e.target.value as "PRODUCTS" | "OPENING_STOCK");
                    setDryRunResult(null);
                    setImportCommitted(false);
                    setBanner(null);
                  }}
                  className="w-full bg-[#f8fafc] border border-border rounded-element p-2.5 text-xs font-bold text-foreground outline-none focus:border-brand"
                >
                  <option value="PRODUCTS">دليل المنتجات والأصناف والأسعار</option>
                  <option value="OPENING_STOCK">الأرصدة الافتتاحية للمخازن</option>
                </select>
                <p className="text-[11px] text-muted mt-1.5 leading-relaxed">
                  يدعم صيغ XLSX, XLS, وCSV مع قراءة العناوين والوحدات باللغتين العربية والإنجليزية.
                </p>
              </div>

              <div className="md:col-span-2">
                <label className="block text-xs font-bold text-foreground mb-1.5">
                  رفع ملف البيانات
                </label>
                <div className="border-2 border-dashed border-border rounded-card p-6 text-center hover:border-brand transition-colors bg-[#f8fafc]">
                  <UploadCloud className="w-8 h-8 text-brand mx-auto mb-2" />
                  <p className="text-xs font-bold text-foreground">
                    {selectedFile ? selectedFile.name : "اضغط لاختيار الملف أو اسحبه هنا"}
                  </p>
                  <p className="text-[11px] text-muted mt-1">
                    {selectedFile
                      ? `الحجم: ${(selectedFile.size / 1024).toFixed(1)} كيلوبايت`
                      : "الصيغ المدعومة: .xlsx, .xls, .csv بحجم أقصى 15 ميجابايت"}
                  </p>
                  <input
                    type="file"
                    accept=".xlsx,.xls,.csv"
                    onChange={handleFileUpload}
                    className="hidden"
                    id="excel-file-input"
                  />
                  <label
                    htmlFor="excel-file-input"
                    className="inline-flex items-center justify-center gap-2 rounded-element font-bold text-xs h-8 px-3 mt-3 cursor-pointer bg-slate-100 text-foreground hover:bg-slate-200 transition-all"
                  >
                    <span>{selectedFile ? "تغيير الملف" : "اختيار ملف"}</span>
                  </label>
                </div>
              </div>
            </div>

            <div className="mt-4 rounded-xl border border-border bg-[#f8fafc] p-3 text-[11px] text-muted space-y-1">
              <strong className="block text-foreground">دليل الأعمدة والوحدات المقبولة:</strong>
              {importType === "PRODUCTS" ? (
                <>
                  <p>الأعمدة: <span className="font-semibold text-foreground">كود الصنف (code)</span> · <span className="font-semibold text-foreground">اسم الصنف (name_ar)</span> · <span className="font-semibold text-foreground">التصنيف (category)</span> · <span className="font-semibold text-foreground">وحدة الأساس (base_unit)</span> · <span className="font-semibold text-foreground">سعر البيع (price / sale_price)</span> · <span className="font-semibold text-foreground">التكلفة (cost)</span> · <span className="font-semibold text-foreground">حد الطلب (reorder)</span> · <span className="font-semibold text-foreground">الرصيد الافتتاحي (opening_balance)</span> · <span className="font-semibold text-foreground">المخزن (warehouse)</span> · <span className="font-semibold text-foreground">الباركود (barcode)</span></p>
                  <p>الوحدات: <span className="font-semibold text-foreground">طن (TON)، شيكارة (BAG)، متر مكعب (M3)، كجم (KG)، ألف طوبة (THOUSAND_BRICKS)، عدد/قطعة (PIECE)، لتر (LITER)، متر (METER)</span></p>
                </>
              ) : (
                <p>الأعمدة: <span className="font-semibold text-foreground">كود الصنف (code)</span> · <span className="font-semibold text-foreground">المخزن (warehouse)</span> · <span className="font-semibold text-foreground">الكمية الافتتاحية (opening_qty)</span> · <span className="font-semibold text-foreground">تكلفة الوحدة (unit_cost)</span> · <span className="font-semibold text-foreground">السبب (reason)</span></p>
              )}
            </div>

            {selectedFile && !dryRunResult && (
              <div className="mt-6 pt-4 border-t border-border flex justify-end">
                <Button
                  variant="default"
                  onClick={handleRunDryRun}
                  disabled={isProcessing}
                >
                  <Play className="w-4 h-4" />
                  <span>{isProcessing ? "جارٍ فحص الملف..." : "فحص ومعاينة البيانات"}</span>
                </Button>
              </div>
            )}
          </div>

          {/* Step 3: Dry Run Results */}
          {dryRunResult && (
            <div className="bg-surface border border-border rounded-card p-6 shadow-card space-y-6">
              <div className="flex items-center justify-between pb-3 border-b border-border">
                <div>
                  <h3 className="text-sm font-extrabold text-foreground">
                    نتيجة فحص ومعاينة الملف قبل الحفظ
                  </h3>
                  <p className="text-[11px] text-muted">
                    فحص الصفوف، التأكد من عدم تكرار الأكواد، ومطابقة وحدات القياس.
                  </p>
                </div>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setDryRunResult(null);
                    setSelectedFile(null);
                  }}
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>إعادة الفحص</span>
                </Button>
              </div>

              {/* Stats */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div className="p-4 rounded-card bg-[#f8fafc] border border-border">
                  <span className="text-xs text-muted font-bold block mb-1">إجمالي الصفوف المقروءة</span>
                  <strong className="text-xl font-extrabold text-foreground">
                    {dryRunResult.totalRows} صف
                  </strong>
                </div>
                <div className="p-4 rounded-card bg-status-green-bg border border-[#c2ebd5]">
                  <span className="text-xs text-status-green font-bold block mb-1">
                    الصفوف السليمة الجاهزة للترحيل
                  </span>
                  <strong className="text-xl font-extrabold text-status-green">
                    {dryRunResult.validCount} صف
                  </strong>
                </div>
                <div className="p-4 rounded-card bg-status-red-bg border border-[#fad7d7]">
                  <span className="text-xs text-status-red font-bold block mb-1">
                    الصفوف المعيبة التي تحتوي أخطاء
                  </span>
                  <strong className="text-xl font-extrabold text-status-red">
                    {dryRunResult.invalidCount} خطأ
                  </strong>
                </div>
              </div>

              {dryRunResult.warnings && dryRunResult.warnings.length > 0 && (
                <div className="rounded-element border border-amber-300 bg-amber-50 p-3 text-xs font-bold text-amber-900 space-y-1">
                  {dryRunResult.warnings.map((w: string, i: number) => (
                    <p key={i} className="flex items-center gap-1.5">
                      <AlertTriangle className="w-4 h-4 shrink-0" />
                      <span>{w}</span>
                    </p>
                  ))}
                </div>
              )}

              {/* Errors Breakdown (if any) */}
              {dryRunResult.errors.length > 0 && (
                <div className="border border-border rounded-element overflow-hidden">
                  <div className="p-3 bg-[#fff0f0] border-b border-[#fad7d7] text-status-red text-xs font-bold flex items-center gap-2">
                    <XCircle className="w-4 h-4" />
                    <span>تقرير الأخطاء المكتشفة في الملف (يرجى تصحيحها):</span>
                  </div>
                  <div className="max-h-60 overflow-y-auto">
                    <table className="w-full text-right text-xs">
                      <thead className="bg-[#f8fafc] text-muted border-b border-border">
                        <tr>
                          <th className="py-2 px-3 font-bold">رقم الصف</th>
                          <th className="py-2 px-3 font-bold">الحقل</th>
                          <th className="py-2 px-3 font-bold">الخطأ المكتشف</th>
                          <th className="py-2 px-3 font-bold">القيمة المدخلة</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border">
                        {dryRunResult.errors.map((err: any, idx: number) => (
                          <tr key={idx} className="hover:bg-black/[0.01]">
                            <td className="py-2 px-3 font-mono font-bold text-foreground">
                              الصف {err.rowNumber}
                            </td>
                            <td className="py-2 px-3 font-semibold text-foreground">{err.field}</td>
                            <td className="py-2 px-3 text-status-red font-medium">{err.error}</td>
                            <td className="py-2 px-3 text-muted font-mono">{String(err.rawValue ?? "-")}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {/* Valid Rows Preview Table */}
              {dryRunResult.validRows.length > 0 && (
                <div>
                  <h4 className="text-xs font-bold text-foreground mb-2">
                    معاينة عينة من الصفوف الصالحة للترحيل:
                  </h4>
                  <div className="border border-border rounded-element overflow-x-auto">
                    <table className="w-full text-right text-xs">
                      <thead className="bg-[#f8fafc] text-muted border-b border-border">
                        <tr>
                          {importType === "OPENING_STOCK" ? (
                            <>
                              <th className="py-2 px-3 font-bold">كود الصنف</th>
                              <th className="py-2 px-3 font-bold">المخزن</th>
                              <th className="py-2 px-3 font-bold">الكمية الافتتاحية</th>
                              <th className="py-2 px-3 font-bold">تكلفة الوحدة</th>
                              <th className="py-2 px-3 font-bold">السبب</th>
                            </>
                          ) : (
                            <>
                              <th className="py-2 px-3 font-bold">كود الصنف</th>
                              <th className="py-2 px-3 font-bold">الاسم بالعربية</th>
                              <th className="py-2 px-3 font-bold">وحدة الأساس</th>
                              <th className="py-2 px-3 font-bold">سعر البيع</th>
                              <th className="py-2 px-3 font-bold">تكلفة الاستبدال</th>
                              <th className="py-2 px-3 font-bold">رصيد افتتاحي</th>
                            </>
                          )}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border">
                        {dryRunResult.validRows.slice(0, 8).map((row: any, idx: number) => (
                          <tr key={idx}>
                            {importType === "OPENING_STOCK" ? (
                              <>
                                <td className="py-2 px-3 font-mono font-bold text-foreground">{row.code}</td>
                                <td className="py-2 px-3 font-bold text-foreground">{row.warehouse}</td>
                                <td className="py-2 px-3 font-bold text-brand">{row.opening_qty}</td>
                                <td className="py-2 px-3 text-muted">{row.unit_cost ?? "-"}</td>
                                <td className="py-2 px-3 text-muted">{row.reason}</td>
                              </>
                            ) : (
                              <>
                                <td className="py-2 px-3 font-mono font-bold text-foreground">{row.code}</td>
                                <td className="py-2 px-3 font-bold text-foreground">{row.name_ar}</td>
                                <td className="py-2 px-3 text-muted">{row.base_unit}</td>
                                <td className="py-2 px-3 font-bold text-brand">{row.current_sale_price} ج.م</td>
                                <td className="py-2 px-3 text-muted">{row.replacement_cost} ج.م</td>
                                <td className="py-2 px-3 text-muted">{row.opening_qty > 0 ? `${row.opening_qty} (${row.warehouse})` : "-"}</td>
                              </>
                            )}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {/* Commit Action */}
              <div className="pt-4 border-t border-border flex items-center justify-between">
                <span className="text-xs text-muted">
                  {importCommitted ? (
                    <span className="text-status-green font-bold flex items-center gap-1.5">
                      <CheckCircle2 className="w-4 h-4" />
                      <span>تم ترحيل البيانات بنجاح!</span>
                    </span>
                  ) : (
                    "تأكيد استيراد الصفوف السليمة وتجاهل المعيبة"
                  )}
                </span>
                <Button
                  variant="default"
                  onClick={handleCommitImport}
                  disabled={isProcessing || importCommitted || dryRunResult.validCount === 0}
                >
                  <FileCheck className="w-4 h-4" />
                  <span>{isProcessing ? "جارٍ استيراد الأصناف..." : `اعتماد واستيراد الصفوف السليمة (${dryRunResult.validCount})`}</span>
                </Button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Tab 2: Templates */}
      {activeTab === "TEMPLATES" && (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          <div className="bg-surface border border-border rounded-card p-5 shadow-card space-y-3">
            <div className="flex items-center gap-2">
              <FileSpreadsheet className="w-5 h-5 text-brand" />
              <h3 className="text-sm font-extrabold text-foreground">قالب دليل الأصناف والأسعار</h3>
            </div>
            <p className="text-xs text-muted leading-relaxed">
              يشمل أعمدة كود الصنف، الاسم بالعربية، التصنيف، وحدة الأساس، سعر البيع الحالي، تكلفة الاستبدال، وخصائص مواد البناء.
            </p>
            <Button variant="default" size="sm" className="w-full" onClick={handleDownloadTemplate}>
              <Download className="w-3.5 h-3.5" />
              <span>تنزيل القالب (XLSX)</span>
            </Button>
          </div>

          <div className="bg-surface border border-border rounded-card p-5 shadow-card space-y-3">
            <div className="flex items-center gap-2">
              <FileSpreadsheet className="w-5 h-5 text-status-blue" />
              <h3 className="text-sm font-extrabold text-foreground">قالب العملاء والمديونيات</h3>
            </div>
            <p className="text-xs text-muted leading-relaxed">
              يشمل كود العميل، الاسم، رقم الهاتف، الحد الائتماني، فترة السماح، والرصيد الافتتاحي.
            </p>
            <Button variant="secondary" size="sm" className="w-full" onClick={handleDownloadCustomersTemplate}>
              <Download className="w-3.5 h-3.5" />
              <span>تنزيل القالب (XLSX)</span>
            </Button>
          </div>

          <div className="bg-surface border border-border rounded-card p-5 shadow-card space-y-3">
            <div className="flex items-center gap-2">
              <FileSpreadsheet className="w-5 h-5 text-status-green" />
              <h3 className="text-sm font-extrabold text-foreground">قالب الأرصدة الافتتاحية</h3>
            </div>
            <p className="text-xs text-muted leading-relaxed">
              تسجيل رصيد بداية المدة لكل مخزن مع تكلفة شراء الوحدة لحساب تكلفة المخزون بدقة من أول يوم.
            </p>
            <Button variant="secondary" size="sm" className="w-full" onClick={handleDownloadOpeningTemplate}>
              <Download className="w-3.5 h-3.5" />
              <span>تنزيل القالب (XLSX)</span>
            </Button>
          </div>

          <div className="bg-surface border border-border rounded-card p-5 shadow-card space-y-3 md:col-span-3 border-brand/30 bg-brand-soft/30">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-extrabold text-foreground">تصدير البيانات الحية — دليل الأصناف والأسعار والأرصدة</h3>
                <p className="text-xs text-muted mt-0.5">
                  تنزيل ملف Excel يحتوي على جميع الأصناف الحالية وأسعار البيع والتكلفة والرصيد الفعلي بكل مخزن.
                </p>
              </div>
              <Button variant="default" size="sm" onClick={() => void handleExportLiveProducts()}>
                <Download className="w-3.5 h-3.5" />
                <span>تصدير دليل الأصناف الحالي (XLSX)</span>
              </Button>
            </div>
          </div>
        </div>
      )}
    </AppShell>
  );
}
