"use client";

import React, { createContext, useCallback, useContext, useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { ERP_REALTIME_EVENT } from "@/lib/supabase/realtime";
import {
  ERP_BRANCH_CHANGE_EVENT,
  getInstantCache,
  invalidateInstantCache,
  setInstantCache,
} from "@/lib/cache/instant-cache";
import { switchCurrentBranchAction } from "@/server/actions/settings";
import { getCurrentRoleName } from "@/server/actions/users";

export type SidebarMode = "expanded" | "collapsed" | "hidden";

export interface UserAccess {
  roleCode: string;
  roleName?: string;
  permissions: Record<string, boolean>;
}

export interface BranchItem {
  id: string;
  name_ar: string;
  address: string | null;
  is_active: boolean;
}

interface ShellSnapshot {
  userAccess: UserAccess | null;
  organizationId: string;
  brand: { name: string; logo: string };
  branches: BranchItem[];
  activeBranchId: string;
  adminName: string;
}

interface ShellContextValue {
  userAccess: UserAccess | null;
  organizationId: string;
  accessLoaded: boolean;
  brand: { name: string; logo: string };
  branches: BranchItem[];
  activeBranchId: string;
  adminName: string;
  switchingBranch: boolean;
  sidebarMode: SidebarMode;
  setSidebarMode: (mode: SidebarMode) => void;
  openGroups: Record<string, boolean>;
  setOpenGroups: React.Dispatch<React.SetStateAction<Record<string, boolean>>>;
  switchBranch: (branchId: string) => Promise<void>;
  refreshShell: () => Promise<void>;
}

const SHELL_CACHE_KEY = "shell:bootstrap";

const defaultBrand = { name: "شركة شديد", logo: "" };

const ShellContext = createContext<ShellContextValue | null>(null);

export function ShellProvider({ children }: { children: React.ReactNode }) {
  const [userAccess, setUserAccess] = useState<UserAccess | null>(null);
  const [organizationId, setOrganizationId] = useState("");
  const [accessLoaded, setAccessLoaded] = useState<boolean>(false);
  const [brand, setBrand] = useState<{ name: string; logo: string }>(defaultBrand);
  const [branches, setBranches] = useState<BranchItem[]>([]);
  const [activeBranchId, setActiveBranchId] = useState<string>("");
  const [adminName, setAdminName] = useState<string>("");
  const [switchingBranch, setSwitchingBranch] = useState(false);

  const [sidebarMode, setSidebarModeState] = useState<SidebarMode>("expanded");
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({
    home: true,
    commerce: true,
    inventory: true,
    partners: true,
    finance: true,
    reports: true,
    people: true,
    system: true,
  });

  useEffect(() => {
    const cachedSnapshot = getInstantCache<ShellSnapshot>(SHELL_CACHE_KEY);
    if (cachedSnapshot) {
      setUserAccess(cachedSnapshot.userAccess);
      setOrganizationId(cachedSnapshot.organizationId || "");
      setAccessLoaded(Boolean(cachedSnapshot.userAccess));
      setBrand(cachedSnapshot.brand);
      setBranches(cachedSnapshot.branches);
      setActiveBranchId(cachedSnapshot.activeBranchId);
      setAdminName(cachedSnapshot.adminName);
    }
    const savedMode = window.localStorage.getItem("erp-sidebar-mode");
    if (savedMode === "collapsed") {
      setSidebarModeState("expanded");
      window.localStorage.setItem("erp-sidebar-mode", "expanded");
    } else if (savedMode === "expanded" || savedMode === "hidden") {
      setSidebarModeState(savedMode);
    }
  }, []);

  const setSidebarMode = useCallback((mode: SidebarMode) => {
    const nextMode = mode === "collapsed" ? "expanded" : mode;
    setSidebarModeState(nextMode);
    window.localStorage.setItem("erp-sidebar-mode", nextMode);
  }, []);

  const redirectToExpiredLogin = useCallback(() => {
    setUserAccess(null);
    setOrganizationId("");
    setAccessLoaded(true);
    setBrand(defaultBrand);
    setBranches([]);
    setActiveBranchId("");
    setAdminName("");
    invalidateInstantCache();
    if (typeof window !== "undefined") {
      const path = window.location.pathname;
      if (path !== "/login" && !path.startsWith("/auth")) {
        window.location.replace("/login?expired=1");
      }
    }
  }, []);

  const refreshShell = useCallback(async () => {
    const supabase = createClient();
    const {
      data: { user },
      error: userError,
    } = await supabase.auth.getUser();

    if (userError || !user) {
      redirectToExpiredLogin();
      return;
    }

    const [{ data: branchRows, error: branchesError }, { data: org }] = await Promise.all([
      supabase
        .from("branches")
        .select("id,name_ar,address,is_active")
        .eq("is_active", true)
        .order("name_ar"),
      supabase.from("organizations").select("name_ar,settings").maybeSingle(),
    ]);

    const { data: profile, error: profileError } = await supabase
      .from("profiles")
      .select("organization_id,role_code,permissions_json,branch_id,full_name")
      .eq("id", user.id)
      .maybeSingle();

    if (profileError || !profile || !profile.organization_id || branchesError) {
      redirectToExpiredLogin();
      return;
    }

    const nextOrganizationId = profile.organization_id;
    const profileFullName = profile.full_name || "";
    const roleNameResult = await getCurrentRoleName();
    const nextAccess: UserAccess = {
      roleCode: profile.role_code,
      roleName: roleNameResult.success ? roleNameResult.roleName : "",
      permissions: (profile.permissions_json || {}) as Record<string, boolean>,
    };
    const profileBranchId = profile.branch_id || "";

    const orgSettings = (org?.settings || {}) as {
      branding?: { site_name?: string; logo_data_url?: string };
      system_admin_name?: string;
    };

    const nextBrand = {
      name: orgSettings.branding?.site_name || org?.name_ar || "شركة شديد",
      logo: orgSettings.branding?.logo_data_url || "",
    };
    const nextBranches = branchRows || [];
    const nextActiveBranchId = profileBranchId || nextBranches[0]?.id || "";
    const nextAdminName = profileFullName.trim() || orgSettings.system_admin_name?.trim() || "محمد مصطفى";

    setUserAccess(nextAccess);
    setOrganizationId(nextOrganizationId);
    setAccessLoaded(true);
    setBrand(nextBrand);
    setBranches(nextBranches);
    setActiveBranchId(nextActiveBranchId);
    setAdminName(nextAdminName);

    setInstantCache<ShellSnapshot>(SHELL_CACHE_KEY, {
      userAccess: nextAccess,
      organizationId: nextOrganizationId,
      brand: nextBrand,
      branches: nextBranches,
      activeBranchId: nextActiveBranchId,
      adminName: nextAdminName,
    });
  }, [redirectToExpiredLogin]);

  useEffect(() => {
    void refreshShell();

    const handleAdminNameUpdate = (event: Event) => {
      const name = (event as CustomEvent<string>).detail;
      if (name) setAdminName(name);
    };

    const handleRealtime = (event: Event) => {
      const detail = (event as CustomEvent<{ table: string }>).detail;
      if (
        detail?.table === "profiles" ||
        detail?.table === "branches" ||
        detail?.table === "organizations"
      ) {
        void refreshShell();
      }
    };

    const supabase = createClient();
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event) => {
      if (event === "SIGNED_OUT") {
        invalidateInstantCache();
        setUserAccess(null);
        if (typeof window !== "undefined" && window.location.pathname !== "/login") {
          window.location.replace("/login?expired=1");
        }
      } else if (event === "SIGNED_IN" || event === "TOKEN_REFRESHED") {
        void refreshShell();
      }
    });

    window.addEventListener("system-admin-name-updated", handleAdminNameUpdate);
    window.addEventListener(ERP_REALTIME_EVENT, handleRealtime);
    return () => {
      subscription.unsubscribe();
      window.removeEventListener("system-admin-name-updated", handleAdminNameUpdate);
      window.removeEventListener(ERP_REALTIME_EVENT, handleRealtime);
    };
  }, [refreshShell]);

  const switchBranch = useCallback(
    async (branchId: string) => {
      if (!branchId || branchId === activeBranchId) return;
      const previousBranchId = activeBranchId;

      // Optimistic update: instant UI feedback without full page reload
      setActiveBranchId(branchId);
      setSwitchingBranch(true);
      window.localStorage.setItem("erp-branch-id", branchId);
      invalidateInstantCache();
      window.dispatchEvent(
        new CustomEvent(ERP_BRANCH_CHANGE_EVENT, { detail: { branchId } })
      );

      try {
        await switchCurrentBranchAction(branchId);
        void refreshShell();
      } catch (error) {
        setActiveBranchId(previousBranchId);
        window.localStorage.setItem("erp-branch-id", previousBranchId);
        window.dispatchEvent(
          new CustomEvent(ERP_BRANCH_CHANGE_EVENT, {
            detail: { branchId: previousBranchId },
          })
        );
        alert(error instanceof Error ? error.message : "تعذر تغيير الفرع");
      } finally {
        setSwitchingBranch(false);
      }
    },
    [activeBranchId, refreshShell]
  );

  return (
    <ShellContext.Provider
      value={{
        userAccess,
        organizationId,
        accessLoaded,
        brand,
        branches,
        activeBranchId,
        adminName,
        switchingBranch,
        sidebarMode,
        setSidebarMode,
        openGroups,
        setOpenGroups,
        switchBranch,
        refreshShell,
      }}
    >
      {children}
    </ShellContext.Provider>
  );
}

export function useShell() {
  const ctx = useContext(ShellContext);
  if (!ctx) {
    throw new Error("useShell must be used within ShellProvider");
  }
  return ctx;
}
