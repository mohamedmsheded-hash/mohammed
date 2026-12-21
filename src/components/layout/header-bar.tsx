"use client";

import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Bell, Menu, Building, Shield, PanelRightOpen, PanelRightClose, LogOut } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { Button } from "@/components/ui/button";
import { auditRoleLabel } from "@/lib/audit-display";
import { invalidateInstantCache } from "@/lib/cache/instant-cache";
import { signOutAction } from "@/server/actions/auth";
import { useShell } from "./shell-context";

interface HeaderBarProps {
  onToggleMenu: () => void;
  title?: string;
  breadcrumb?: string;
  onToggleSidebar: () => void;
  sidebarHidden: boolean;
}

export function HeaderBar({ onToggleMenu, onToggleSidebar, sidebarHidden, title = "لوحة التحكم", breadcrumb = "الرئيسية" }: HeaderBarProps) {
  const { branches, activeBranchId, adminName, switchingBranch, switchBranch, userAccess } = useShell();
  const [signingOut, setSigningOut] = useState(false);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const notificationsRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!notificationsOpen) return;
    const handleOutsideClick = (event: MouseEvent) => {
      if (notificationsRef.current && !notificationsRef.current.contains(event.target as Node)) {
        setNotificationsOpen(false);
      }
    };
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setNotificationsOpen(false);
    };
    document.addEventListener("mousedown", handleOutsideClick);
    document.addEventListener("keydown", handleEscape);
    return () => {
      document.removeEventListener("mousedown", handleOutsideClick);
      document.removeEventListener("keydown", handleEscape);
    };
  }, [notificationsOpen]);

  const handleSignOut = async () => {
    if (signingOut) return;
    setSigningOut(true);
    try {
      await signOutAction();
    } finally {
      try {
        await createClient().auth.signOut({ scope: "local" });
      } finally {
        invalidateInstantCache();
        window.location.replace("/login");
      }
    }
  };

  const handleBranchChange = async (branchId: string) => {
    await switchBranch(branchId);
  };

  const activeBranch = branches.find((branch) => branch.id === activeBranchId);

  return (
    <header className="h-[64px] sm:h-[70px] bg-white/95 border-b border-border sticky top-0 z-20 backdrop-blur-md px-3 sm:px-4 md:px-8 flex items-center justify-between gap-2 overflow-x-clip">
      {/* Right Side: Title & Breadcrumbs + Mobile Menu Trigger */}
      <div className="flex items-center gap-2 sm:gap-3 min-w-0 flex-1">
        <button
          type="button"
          onClick={onToggleSidebar}
          className="hidden md:grid shrink-0 w-9 h-9 place-items-center rounded-element border border-border bg-white text-muted hover:text-foreground hover:bg-[#fafbfd] transition-colors"
          aria-label={sidebarHidden ? "إظهار القائمة الجانبية" : "إخفاء القائمة الجانبية"}
          title={sidebarHidden ? "إظهار القائمة الجانبية" : "إخفاء القائمة الجانبية"}
        >
          {sidebarHidden ? <PanelRightOpen className="w-4 h-4" /> : <PanelRightClose className="w-4 h-4" />}
        </button>
        <Button
          variant="outline"
          size="icon"
          className="md:hidden shrink-0 h-9 w-9"
          onClick={onToggleMenu}
          aria-label="القائمة"
        >
          <Menu className="w-5 h-5 text-foreground" />
        </Button>

        <div className="min-w-0 flex-1">
          <div className="hidden sm:flex text-[11px] text-muted items-center gap-1.5 font-medium whitespace-nowrap truncate">
            <span className="truncate">{breadcrumb}</span>
            <span>/</span>
            <span className="text-foreground font-bold truncate">{title}</span>
          </div>
          <div className="text-sm sm:text-base font-extrabold text-foreground truncate">
            {title}
          </div>
        </div>
      </div>

      {/* Left Side: Branch Indicator & Profile */}
      <div className="flex items-center gap-1.5 sm:gap-2.5 md:gap-3 shrink-0">
        <label className="hidden lg:flex items-center gap-2 px-3 py-1.5 bg-[#f8fafc] border border-border rounded-element text-xs text-foreground font-bold whitespace-nowrap">
          <Building className="w-3.5 h-3.5 text-brand shrink-0" />
          <span className="hidden xl:inline text-[10px] text-muted whitespace-nowrap">الفرع الحالي</span>
          <select
            value={activeBranchId}
            onChange={(event) => void handleBranchChange(event.target.value)}
            disabled={switchingBranch || branches.length === 0}
            className="max-w-[160px] xl:max-w-[190px] bg-transparent outline-none text-xs font-extrabold cursor-pointer disabled:opacity-60 truncate"
            aria-label="تغيير الفرع الحالي"
          >
            {branches.length === 0 && <option value="">جاري تحميل الفروع...</option>}
            {branches.map((branch) => (
              <option key={branch.id} value={branch.id}>{branch.name_ar}</option>
            ))}
          </select>
          {activeBranch?.address && <span className="hidden 2xl:inline text-[10px] text-muted truncate max-w-[160px]">({activeBranch.address})</span>}
        </label>

        {/* Notifications Icon */}
        <div className="relative" ref={notificationsRef}>
          <button
            type="button"
            onClick={() => setNotificationsOpen((prev) => !prev)}
            className="w-9 h-9 border border-border bg-white rounded-element grid place-items-center text-muted hover:text-foreground relative transition-colors shadow-sm shrink-0"
            aria-label="التنبيهات"
            aria-expanded={notificationsOpen}
            aria-haspopup="true"
          >
            <Bell className="w-4 h-4" />
            <span className="w-2 h-2 rounded-full bg-brand absolute top-2 left-2 ring-2 ring-white" />
          </button>
          {notificationsOpen && (
            <div className="fixed left-3 right-3 top-[68px] sm:absolute sm:left-0 sm:right-auto sm:top-auto sm:mt-2 sm:w-72 rounded-xl border border-border bg-white p-3 shadow-lg z-40 text-right">
              <div className="flex items-center justify-between border-b border-border pb-2 mb-2">
                <span className="text-xs font-extrabold text-foreground">مركز التنبيهات السريع</span>
                <span className="text-[10px] text-muted">روابط المتابعة</span>
              </div>
              <div className="space-y-1.5 text-xs">
                <Link
                  href="/inventory"
                  onClick={() => setNotificationsOpen(false)}
                  className="block rounded-lg px-2.5 py-2 hover:bg-[#f8fafc] transition-colors"
                >
                  <b className="block text-foreground">تنبيهات نواقص المخزون</b>
                  <span className="text-[10px] text-muted">مراجعة الأصناف التي بلغت حد إعادة الطلب</span>
                </Link>
                <Link
                  href="/finance"
                  onClick={() => setNotificationsOpen(false)}
                  className="block rounded-lg px-2.5 py-2 hover:bg-[#f8fafc] transition-colors"
                >
                  <b className="block text-foreground">مراجعة التحويلات المالية</b>
                  <span className="text-[10px] text-muted">التحقق من صور التحويلات البنكية المعلقة</span>
                </Link>
                <Link
                  href="/reservations"
                  onClick={() => setNotificationsOpen(false)}
                  className="block rounded-lg px-2.5 py-2 hover:bg-[#f8fafc] transition-colors"
                >
                  <b className="block text-foreground">الحجوزات المفتوحة</b>
                  <span className="text-[10px] text-muted">متابعة الحجوزات وتحويلها لفواتير بيع</span>
                </Link>
              </div>
            </div>
          )}
        </div>

        {/* User Profile */}
        <div className="flex items-center gap-1.5 sm:gap-2.5 pr-2 sm:pr-3 border-r border-border shrink-0">
          <div className="w-8 h-8 rounded-element bg-brand-soft text-brand grid place-items-center font-extrabold text-xs shrink-0">
            {adminName.trim().charAt(0).toUpperCase() || "م"}
          </div>
          <div className="hidden md:block text-right min-w-0">
            <b className="text-xs font-bold block text-foreground leading-tight truncate max-w-[120px]">{adminName}</b>
            <div className="flex items-center gap-1 text-[10px] text-muted">
              <Shield className="w-3 h-3 text-brand shrink-0" />
              <span className="truncate max-w-[100px]">
                {userAccess?.roleCode ? auditRoleLabel(userAccess.roleCode, userAccess.roleName) : "جاري التحقق..."}
              </span>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void handleSignOut()}
            disabled={signingOut}
            className="flex h-9 sm:h-10 items-center gap-1.5 rounded-element border border-border bg-white px-2 text-muted hover:border-rose-200 hover:bg-rose-50 hover:text-rose-700 shrink-0"
            aria-label="تسجيل الخروج"
            title="تسجيل الخروج"
          >
            <LogOut className="h-4 w-4" aria-hidden="true" />
            <span className="hidden sm:inline text-[10px] font-bold">خروج</span>
          </button>
        </div>
      </div>
    </header>
  );
}
