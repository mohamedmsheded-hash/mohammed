import React from "react";
import Link from "next/link";
import { ChevronLeft } from "lucide-react";
import { cn } from "@/lib/utils";

interface StatCardProps {
  title: string;
  value: string | number;
  unit?: string;
  subtitle?: string;
  icon?: React.ReactNode | React.ComponentType<{ className?: string }>;
  color?: "primary" | "success" | "warning" | "neutral" | string;
  trend?: {
    value: string;
    isPositive: boolean;
  };
  href?: string;
  onClick?: () => void;
  className?: string;
}

export function StatCard({
  title,
  value,
  unit,
  subtitle,
  icon,
  color,
  trend,
  href,
  onClick,
  className,
}: StatCardProps) {
  const renderIcon = () => {
    if (!icon) return null;
    if (React.isValidElement(icon)) return icon;
    if (typeof icon === "function" || (typeof icon === "object" && icon !== null)) {
      const IconComponent = icon as React.ComponentType<{ className?: string }>;
      const colorClass =
        color === "primary"
          ? "text-brand"
          : color === "success"
          ? "text-status-green"
          : color === "warning"
          ? "text-amber-500"
          : "text-muted/80";
      return <IconComponent className={cn("w-5 h-5", colorClass)} />;
    }
    return null;
  };

  const isInteractive = Boolean(href || onClick);

  const cardClasses = cn(
    "block bg-surface border border-border rounded-card p-4 shadow-card min-w-0 transition-all text-right w-full",
    isInteractive
      ? "cursor-pointer hover:border-brand/50 hover:shadow-md hover:-translate-y-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand group"
      : "hover:shadow-md",
    className
  );

  const content = (
    <>
      <div className="flex items-center justify-between text-muted text-xs font-semibold mb-2">
        <span className={cn(isInteractive && "group-hover:text-foreground transition-colors")}>{title}</span>
        {icon && <div className="text-muted/80">{renderIcon()}</div>}
      </div>
      <div className="flex min-h-7 items-baseline gap-1.5 text-xl font-extrabold text-foreground tracking-tight">
        <span>{value}</span>
        {unit && <span className="text-xs font-normal text-muted">{unit}</span>}
      </div>
      {(subtitle || trend || isInteractive) && (
        <div className="mt-2 pt-2 border-t border-border/60 flex items-center justify-between gap-2 text-[11px] text-muted">
          {subtitle ? <span>{subtitle}</span> : <span />}
          <div className="flex items-center gap-1.5 shrink-0">
            {trend && (
              <span
                className={cn(
                  "font-bold",
                  trend.isPositive ? "text-status-green" : "text-status-red"
                )}
              >
                {trend.isPositive ? "↑ " : "↓ "}
                {trend.value}
              </span>
            )}
            {isInteractive && (
              <ChevronLeft className="w-3.5 h-3.5 text-muted/60 group-hover:text-brand group-hover:-translate-x-0.5 transition-all" />
            )}
          </div>
        </div>
      )}
    </>
  );

  if (href) {
    return (
      <Link href={href} className={cardClasses}>
        {content}
      </Link>
    );
  }

  if (onClick) {
    return (
      <button type="button" onClick={onClick} className={cardClasses}>
        {content}
      </button>
    );
  }

  return <div className={cardClasses}>{content}</div>;
}
