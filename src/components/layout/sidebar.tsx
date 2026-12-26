"use client";

import React from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  LayoutDashboard,
  Receipt,
  ShoppingCart,
  FileSpreadsheet,
  Truck,
  RotateCcw,
  Package,
  Boxes,
  Users,
  Building2,
  Wallet,
  CreditCard,
  BarChart3,
  FileUp,
  ShieldCheck,
  Archive,
  History,
  Settings,
  Flame,
  ChevronDown,
  PanelRightOpen,
  X,
  GitBranch,
  Clock3,
  Building,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { canAccessPath } from "@/lib/auth/permissions";
import { useShell, type SidebarMode } from "./shell-context";

interface NavItem {
  id: string;
  label: string;
  href: string;
  icon: React.ComponentType<{ className?: string }>;
  badge?: string;
}

export const navItems: NavItem[] = [
  { id: "dashboard", label: "لوحة التحكم", href: "/", icon: LayoutDashboard },
  { id: "sales", label: "البيع والفواتير", href: "/sales", icon: Receipt, badge: "جديد" },
  { id: "quotes", label: "عروض الأسعار", href: "/quotes", icon: FileSpreadsheet },
  { id: "reservations", label: "الحجوزات", href: "/reservations", icon: Archive },
  { id: "returns", label: "المرتجعات", href: "/returns", icon: RotateCcw },
  { id: "purchases", label: "الشراء والاستلام", href: "/purchases", icon: ShoppingCart },
  { id: "products", label: "الأصناف والأسعار", href: "/products", icon: Package },
  { id: "inventory", label: "المخزون والجرد", href: "/inventory", icon: Boxes },
  { id: "customers", label: "العملاء", href: "/customers", icon: Users },
  { id: "contractors", label: "المقاولون والعمولات", href: "/contractors", icon: Users },
  { id: "suppliers", label: "الموردين", href: "/suppliers", icon: Building2 },
  { id: "finance", label: "الخزنة والحسابات", href: "/finance", icon: Wallet },
  { id: "expenses", label: "المصروفات", href: "/expenses", icon: CreditCard },
  { id: "reports", label: "التقارير والمخزون", href: "/reports", icon: BarChart3, badge: "تقويم + PDF" },
  { id: "excel", label: "استيراد وتصدير Excel", href: "/excel", icon: FileUp, badge: "مهم" },
  { id: "users", label: "الموظفون والصلاحيات", href: "/users", icon: ShieldCheck },
  { id: "attendance", label: "الحضور والانصراف", href: "/attendance", icon: Clock3 },
  { id: "delivery", label: "التوصيل والمناديب", href: "/delivery", icon: Truck },
  { id: "activity", label: "سجل الحركات والتغييرات", href: "/activity", icon: History },
  { id: "archive", label: "الأرشيف", href: "/archive", icon: Archive },
  { id: "branches", label: "الفروع", href: "/branches", icon: GitBranch },
  { id: "settings", label: "الإعدادات والنسخ الاحتياطي", href: "/settings", icon: Settings },
];

interface NavGroup {
  id: string;
  label: string;
  items: NavItem[];
}

export const navGroups: NavGroup[] = [
  { id: "home", label: "الرئيسية", items: navItems.filter((item) => item.id === "dashboard") },
  { id: "commerce", label: "البيع والشراء", items: navItems.filter((item) => ["sales", "quotes", "reservations", "returns", "purchases"].includes(item.id)) },
  { id: "inventory", label: "المخزون", items: navItems.filter((item) => ["products", "inventory"].includes(item.id)) },
  { id: "partners", label: "العملاء والمقاولون والموردون", items: navItems.filter((item) => ["customers", "contractors", "suppliers"].includes(item.id)) },
  { id: "finance", label: "الحسابات والخزنة", items: navItems.filter((item) => ["finance", "expenses"].includes(item.id)) },
  { id: "reports", label: "التقارير والأدوات", items: navItems.filter((item) => ["reports", "excel"].includes(item.id)) },
  { id: "people", label: "شؤون الموظفين والتوصيل", items: navItems.filter((item) => ["attendance", "delivery"].includes(item.id)) },
  { id: "system", label: "إدارة النظام", items: navItems.filter((item) => ["users", "activity", "archive", "branches", "settings"].includes(item.id)) },
];

export type { SidebarMode };

interface SidebarProps {
  isOpen?: boolean;
  onClose?: () => void;
  mode: SidebarMode;
  onModeChange: (mode: SidebarMode) => void;
}

export function Sidebar({ isOpen, onClose, mode, onModeChange }: SidebarProps) {
  const pathname = usePathname();
  const router = useRouter();
  const { brand, userAccess, accessLoaded, openGroups, setOpenGroups, branches, activeBranchId, switchingBranch, switchBranch } = useShell();

  React.useEffect(() => {
    const activeGroup = navGroups.find((group) =>
      group.items.some((item) => item.href === "/" ? pathname === "/" : pathname.startsWith(item.href))
    );

    if (activeGroup) {
      setOpenGroups((current) =>
        current[activeGroup.id] ? current : { ...current, [activeGroup.id]: true }
      );
    }
  }, [pathname, setOpenGroups]);

  const isCollapsed = mode === "collapsed";
  const isDesktopHidden = mode === "hidden";
  const isActive = (item: NavItem) => item.href === "/" ? pathname === "/" : pathname.startsWith(item.href);
  const toggleGroup = (groupId: string) => {
    setOpenGroups((current) => ({ ...current, [groupId]: !current[groupId] }));
  };

  return (
    <>
      {/* Mobile Backdrop */}
      {isOpen && (
        <div
          className="fixed inset-0 bg-black/50 z-40 md:hidden backdrop-blur-sm"
          onClick={onClose}
        />
      )}

      <aside
        className={cn(
          "bg-nav text-white fixed right-0 top-0 bottom-0 z-50 md:z-30 border-l border-white/5 transition-[width,transform,visibility] duration-300 ease-out",
          "w-[min(88vw,300px)] md:w-[260px]",
          isCollapsed && "md:w-[76px]",
          isDesktopHidden && "md:w-0 md:-translate-x-full md:border-0 md:overflow-hidden",
          isOpen ? "translate-x-0 visible pointer-events-auto" : "translate-x-full invisible pointer-events-none md:translate-x-0 md:visible md:pointer-events-auto",
          isDesktopHidden ? "overflow-hidden" : "overflow-y-auto"
        )}
      >
        <div className={cn("flex items-center gap-3 px-2 py-4 border-b border-white/10", isCollapsed && "md:justify-center md:px-0")}>
          <div className="w-10 h-10 shrink-0 rounded-xl overflow-hidden bg-gradient-to-br from-[#ff9b48] to-[#e56b19] grid place-items-center text-white shadow-accent font-extrabold text-xl">
            {brand.logo ? <img src={brand.logo} alt="" className="w-full h-full object-cover" /> : <Flame className="w-6 h-6" />}
          </div>
          <div className={cn("min-w-0", isCollapsed && "md:hidden")}>
            <strong className="text-base tracking-wide block font-extrabold text-white truncate">
              {brand.name}
            </strong>
            <small className="text-[#9eacbe] text-[10px] block truncate">
              نظام إدارة تجارة مواد البناء
            </small>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="md:hidden mr-auto w-8 h-8 grid place-items-center rounded-lg text-nav-muted hover:bg-white/10 hover:text-white transition-colors"
            aria-label="إغلاق القائمة"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Mobile/Tablet Branch Switcher */}
        <div className={cn("lg:hidden px-3 pt-3 pb-2 border-b border-white/10", isCollapsed && "md:hidden")}>
          <label className="flex items-center gap-2 px-2.5 py-2 rounded-lg bg-white/5 border border-white/10 text-xs">
            <Building className="w-4 h-4 text-[#ff9b48] shrink-0" />
            <select
              value={activeBranchId}
              onChange={(event) => void switchBranch(event.target.value)}
              disabled={switchingBranch || branches.length === 0}
              className="flex-1 min-w-0 bg-transparent text-white font-bold outline-none truncate"
              aria-label="تغيير الفرع الحالي"
            >
              {branches.length === 0 && <option value="" className="text-gray-900">جاري تحميل الفروع...</option>}
              {branches.map((branch) => (
                <option key={branch.id} value={branch.id} className="text-gray-900">
                  {branch.name_ar}
                </option>
              ))}
            </select>
          </label>
        </div>

        <nav className={cn("px-3 py-4 space-y-3", isCollapsed && "md:px-2")} aria-label="التنقل الرئيسي">
          {navGroups.map((group) => {
            const visibleItems = accessLoaded && userAccess
              ? group.items.filter((item) => canAccessPath(userAccess.roleCode, userAccess.permissions, item.href))
              : [];
            if (visibleItems.length === 0) return null;
            const groupHasActiveItem = visibleItems.some(isActive);
            const groupIsOpen = openGroups[group.id] ?? false;

            return (
              <section key={group.id}>
                <button
                  type="button"
                  onClick={() => toggleGroup(group.id)}
                  className={cn(
                    "w-full flex items-center justify-between px-3 py-1.5 text-[10px] font-extrabold tracking-wide text-[#8493a8] hover:text-white transition-colors",
                    isCollapsed && "md:hidden"
                  )}
                  aria-expanded={groupIsOpen}
                >
                  <span>{group.label}</span>
                  <ChevronDown className={cn("w-3.5 h-3.5 transition-transform", groupIsOpen && "rotate-180")} />
                </button>
                <div className={cn("space-y-1", !groupIsOpen && "hidden", isCollapsed && "md:block")}>
                  {visibleItems.map((item) => {
                    const itemIsActive = isActive(item);
                    const Icon = item.icon;

                    return (
                      <Link
                        key={item.id}
                        href={item.href}
                        prefetch={false}
                        onMouseEnter={() => router.prefetch(item.href)}
                        onFocus={() => router.prefetch(item.href)}
                        onClick={onClose}
                        title={isCollapsed ? item.label : undefined}
                        aria-label={isCollapsed ? item.label : undefined}
                        className={cn(
                          "relative min-h-10 flex items-center gap-3 px-3 rounded-lg text-xs font-semibold transition-colors",
                          isCollapsed && "md:justify-center md:px-0",
                          itemIsActive ? "bg-[#e97825] text-white shadow-accent" : "text-nav-muted hover:bg-white/5 hover:text-white"
                        )}
                      >
                        {itemIsActive && <span className="absolute right-0 top-2 bottom-2 w-0.5 rounded-full bg-white" />}
                        <Icon className={cn("w-[18px] h-[18px] shrink-0", itemIsActive ? "text-white" : "text-nav-muted")} />
                        <span className={cn("truncate", isCollapsed && "md:hidden")}>{item.label}</span>
                        {item.badge && (
                          <span
                            className={cn(
                              "mr-auto text-[9px] px-1.5 py-0.5 rounded-full font-bold whitespace-nowrap",
                              isCollapsed && "md:hidden",
                              itemIsActive ? "bg-white/20 text-white" : "bg-white/10 text-nav-muted"
                            )}
                          >
                            {item.badge}
                          </span>
                        )}
                      </Link>
                    );
                  })}
                </div>
                {groupHasActiveItem && isCollapsed && (
                  <span className="hidden md:block mx-auto mt-1 w-1 h-1 rounded-full bg-brand" aria-hidden="true" />
                )}
              </section>
            );
          })}
        </nav>

      </aside>

      {isDesktopHidden && (
        <button
          type="button"
          onClick={() => onModeChange("expanded")}
          className="hidden md:grid fixed right-4 top-4 z-20 w-10 h-10 place-items-center rounded-lg bg-nav text-white shadow-lg hover:bg-[#24354d] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
          aria-label="إظهار القائمة"
          title="إظهار القائمة"
        >
          <PanelRightOpen className="w-4 h-4" />
        </button>
      )}
    </>
  );
}
