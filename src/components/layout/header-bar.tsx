"use client";

import React, { useState } from "react";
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
    <header className="h-[70px] bg-white/95 border-b border-border sticky top-0 z-20 backdrop-blur-md px-4 md:px-8 flex items-center justify-between">
      {/* Right Side: Title & Breadcrumbs + Mobile Menu Trigger */}
      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={onToggleSidebar}
          className="hidden md:grid w-9 h-9 place-items-center rounded-element border border-border bg-white text-muted hover:text-foreground hover:bg-[#fafbfd] transition-colors"
          aria-label={sidebarHidden ? "إظهار القائمة الجانبية" : "إخفاء القائمة الجانبية"}
          title={sidebarHidden ? "إظهار القائمة الجانبية" : "إخفاء القائمة الجانبية"}
        >
          {sidebarHidden ? <PanelRightOpen className="w-4 h-4" /> : <PanelRightClose className="w-4 h-4" />}
        </button>
        <Button
          variant="outline"
          size="icon"
          className="md:hidden"
          onClick={onToggleMenu}
          aria-label="القائمة"
        >
          <Menu className="w-5 h-5 text-foreground" />
        </Button>

        <div>
          <div className="text-[11px] text-muted flex items-center gap-1.5 font-medium">
            <span>{breadcrumb}</span>
            <span>/</span>
            <span className="text-foreground font-bold">{title}</span>
          </div>
          <div className="text-base font-extrabold text-foreground hidden sm:block">
            {title}
          </div>
        </div>
      </div>

      {/* Left Side: Branch Indicator & Profile */}
      <div className="flex items-center gap-3 md:gap-4">
        <label className="hidden lg:flex items-center gap-2 px-3 py-1.5 bg-[#f8fafc] border border-border rounded-element text-xs text-foreground font-bold">
          <Building className="w-3.5 h-3.5 text-brand" />
          <span className="text-[10px] text-muted">الفرع الحالي</span>
          <select
            value={activeBranchId}
            onChange={(event) => void handleBranchChange(event.target.value)}
            disabled={switchingBranch || branches.length === 0}
            className="max-w-[190px] bg-transparent outline-none text-xs font-extrabold cursor-pointer disabled:opacity-60"
            aria-label="تغيير الفرع الحالي"
          >
            {branches.length === 0 && <option value="">جاري تحميل الفروع...</option>}
            {branches.map((branch) => (
              <option key={branch.id} value={branch.id}>{branch.name_ar}</option>
            ))}
          </select>
          {activeBranch?.address && <span className="hidden xl:inline text-[10px] text-muted">({activeBranch.address})</span>}
        </label>

        {/* Notifications Icon */}
        <button
          className="w-9 h-9 border border-border bg-white rounded-element grid place-items-center text-muted hover:text-foreground relative transition-colors shadow-sm"
          aria-label="التنبيهات"
        >
          <Bell className="w-4 h-4" />
          <span className="w-2 h-2 rounded-full bg-brand absolute top-2 left-2 ring-2 ring-white" />
        </button>

        {/* User Profile */}
        <div className="flex items-center gap-2.5 pr-3 border-r border-border">
          <div className="w-8 h-8 rounded-element bg-brand-soft text-brand grid place-items-center font-extrabold text-xs">
            {adminName.trim().charAt(0) || "م"}
          </div>
          <div className="hidden md:block text-right">
            <b className="text-xs font-bold block text-foreground leading-tight">{adminName}</b>
            <div className="flex items-center gap-1 text-[10px] text-muted">
              <Shield className="w-3 h-3 text-brand" />
              <span>{auditRoleLabel(userAccess?.roleCode || "", userAccess?.roleName)}</span>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void handleSignOut()}
            disabled={signingOut}
            className="flex h-11 items-center gap-1.5 rounded-element border border-border bg-white px-2 text-muted hover:border-rose-200 hover:bg-rose-50 hover:text-rose-700"
            aria-label="تسجيل الخروج"
            title="تسجيل الخروج"
          >
            <LogOut className="h-4 w-4" aria-hidden="true" />
            <span className="text-[10px] font-bold">خروج</span>
          </button>
        </div>
      </div>
    </header>
  );
}
