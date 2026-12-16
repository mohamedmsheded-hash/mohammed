"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Boxes, Home, Menu, Receipt, Wallet } from "lucide-react";
import { canAccessPath } from "@/lib/auth/permissions";
import { cn } from "@/lib/utils";
import { useShell } from "./shell-context";

const destinations = [
  { href: "/", label: "الرئيسية", icon: Home },
  { href: "/sales", label: "البيع", icon: Receipt },
  { href: "/inventory", label: "المخزون", icon: Boxes },
  { href: "/finance", label: "الحسابات", icon: Wallet },
];

interface MobileNavProps {
  onOpenMenu: () => void;
}

export function MobileNav({ onOpenMenu }: MobileNavProps) {
  const pathname = usePathname();
  const { userAccess, accessLoaded } = useShell();

  const visibleDestinations = accessLoaded && userAccess
    ? destinations.filter(({ href }) => canAccessPath(userAccess.roleCode, userAccess.permissions, href))
    : [];

  return (
    <nav
      aria-label="التنقل السريع"
      className="erp-mobile-nav fixed inset-x-0 bottom-0 z-30 border-t border-border bg-white/95 pb-[env(safe-area-inset-bottom)] shadow-[0_-4px_18px_rgba(25,42,65,0.08)] backdrop-blur-md md:hidden"
    >
      <div className="grid min-h-14 grid-cols-5">
        {visibleDestinations.map(({ href, label, icon: Icon }) => {
          const active = href === "/" ? pathname === "/" : pathname.startsWith(href);

          return (
            <Link
              key={href}
              href={href}
              aria-current={active ? "page" : undefined}
              className={cn(
                "flex min-h-14 flex-col items-center justify-center gap-0.5 px-1 text-[10px] font-bold transition-colors",
                active ? "text-brand" : "text-muted hover:text-foreground"
              )}
            >
              <Icon className="h-5 w-5" aria-hidden="true" />
              <span>{label}</span>
            </Link>
          );
        })}
        <button
          type="button"
          onClick={onOpenMenu}
          className="flex min-h-14 flex-col items-center justify-center gap-0.5 px-1 text-[10px] font-bold text-muted transition-colors hover:text-foreground"
          aria-label="فتح كل الأقسام"
        >
          <Menu className="h-5 w-5" aria-hidden="true" />
          <span>القائمة</span>
        </button>
      </div>
    </nav>
  );
}