"use client";

import React, { useState } from "react";
import { Sidebar } from "./sidebar";
import { HeaderBar } from "./header-bar";
import { cn } from "@/lib/utils";
import { SuccessToast } from "@/components/ui/success-toast";
import { useShell } from "./shell-context";
import { MobileNav } from "./mobile-nav";
import { AccessibilityEnhancer } from "@/components/ui/accessibility-enhancer";

interface AppShellProps {
  children: React.ReactNode;
  title?: string;
  breadcrumb?: string;
  breadcrumbs?: Array<{ label: string; href?: string }> | string;
}

export function AppShell({ children, title, breadcrumb, breadcrumbs }: AppShellProps) {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const { sidebarMode, setSidebarMode } = useShell();
  const [actionFeedback, setActionFeedback] = useState<{ message: string; tone: "success" | "error" } | null>(null);

  React.useEffect(() => {
    const nativeAlert = window.alert.bind(window);
    const successPattern = /بنجاح|تم حفظ|تم تسجيل|تم إضافة|تم تحديث|تم إصدار|تم اعتماد|تم تحويل|تم ترحيل|تم تغيير|تم إغلاق/;

    window.alert = (message?: string) => {
      const text = String(message ?? "");
      setActionFeedback({ message: text, tone: successPattern.test(text) ? "success" : "error" });
    };

    return () => {
      window.alert = nativeAlert;
    };
  }, []);

  React.useEffect(() => {
    if (!actionFeedback || actionFeedback.tone === "error") return;
    const timeoutId = window.setTimeout(() => setActionFeedback(null), 4500);
    return () => window.clearTimeout(timeoutId);
  }, [actionFeedback]);

  const handleSidebarModeChange = (mode: typeof sidebarMode) => {
    setSidebarMode(mode);
  };

  const displayBreadcrumb = typeof breadcrumbs === "string" 
    ? breadcrumbs 
    : Array.isArray(breadcrumbs) 
    ? breadcrumbs.slice(0, -1).map((b) => b.label).join(" / ") || breadcrumbs[0]?.label
    : breadcrumb;

  const resolvedTitle =
    title ||
    (Array.isArray(breadcrumbs) && breadcrumbs.length > 0
      ? breadcrumbs[breadcrumbs.length - 1].label
      : undefined);

  return (
    <div className="min-h-screen flex bg-background w-full max-w-full overflow-x-clip">
      <AccessibilityEnhancer />
      <div className="sr-only" role="alert" aria-live="assertive" aria-atomic="true">
        {actionFeedback?.tone === "error" ? actionFeedback.message : ""}
      </div>
      {actionFeedback && <SuccessToast message={actionFeedback.message} tone={actionFeedback.tone} onClose={() => setActionFeedback(null)} />}
      {/* Sidebar Navigation */}
      <div className="print:hidden">
        <Sidebar
          isOpen={sidebarOpen}
          onClose={() => setSidebarOpen(false)}
          mode={sidebarMode}
          onModeChange={handleSidebarModeChange}
        />
      </div>

      {/* Main Content Area */}
      <div
        className={cn(
          "flex-1 min-w-0 flex flex-col transition-[margin] duration-300 ease-out print:mr-0",
          sidebarMode === "expanded" && "md:mr-[260px]",
          sidebarMode === "collapsed" && "md:mr-[76px]"
        )}
      >
        <div className="print:hidden">
          <HeaderBar
            onToggleMenu={() => setSidebarOpen(!sidebarOpen)}
            onToggleSidebar={() => handleSidebarModeChange(sidebarMode === "hidden" ? "expanded" : "hidden")}
            sidebarHidden={sidebarMode === "hidden"}
            title={resolvedTitle}
            breadcrumb={displayBreadcrumb}
          />
        </div>
        <main className="flex-1 min-w-0 p-3.5 sm:p-4 pb-[calc(6.5rem+env(safe-area-inset-bottom))] md:p-8 max-w-[1600px] w-full mx-auto print:p-0">
          {children}
        </main>
      </div>
      {!sidebarOpen && (
        <div className="print:hidden">
          <MobileNav onOpenMenu={() => setSidebarOpen(true)} />
        </div>
      )}
    </div>
  );
}
