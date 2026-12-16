import { describe, expect, it } from "vitest";
import { canAccessPath, effectivePermissionMap, hasPermission, normalizePermissionMap, permissionDefinitions } from "@/lib/auth/permissions";

describe("role-based page access", () => {
  it("allows explicit page access without granting action permissions", () => {
    const permissions = { page_sales_view: true, sales_create: false };

    expect(canAccessPath("STAFF", permissions, "/sales/new")).toBe(true);
    expect(hasPermission("STAFF", permissions, "sales_create")).toBe(false);
  });

  it("keeps existing action grants compatible with their pages", () => {
    expect(canAccessPath("CASHIER", { page_sales_view: true, sales_create: true }, "/sales/new")).toBe(true);
    expect(canAccessPath("CASHIER", { page_sales_view: false, sales_create: true }, "/sales/new")).toBe(false);
    expect(canAccessPath("CASHIER", { sales_create: true }, "/finance")).toBe(false);
  });

  it("grants administrators access while denying unknown paths", () => {
    expect(canAccessPath("ADMIN", {}, "/settings")).toBe(true);
    expect(canAccessPath("STAFF", {}, "/unknown")).toBe(false);
    expect(canAccessPath("ADMIN", {}, "/unknown")).toBe(false);
    expect(canAccessPath("ADMIN", {}, "/archive")).toBe(false);
    expect(canAccessPath("ADMIN", {}, "/quotes")).toBe(false);
    expect(canAccessPath("ADMIN", {}, "/delivery")).toBe(true);
    expect(canAccessPath("ADMIN", {}, "/contractors")).toBe(true);
  });

  it("allows employees to open attendance and limits management to its permission", () => {
    expect(canAccessPath("STAFF", { page_attendance_view: true }, "/attendance")).toBe(true);
    expect(canAccessPath("STAFF", { attendance_manage: true }, "/attendance")).toBe(true);
    expect(canAccessPath("STAFF", {}, "/attendance")).toBe(false);
  });

  it("requires an explicit attendance registration grant", () => {
    expect(hasPermission("STAFF", {}, "attendance_register")).toBe(false);
    expect(hasPermission("STAFF", { attendance_register: true }, "attendance_register")).toBe(true);
    expect(canAccessPath("STAFF", { attendance_register: true }, "/attendance")).toBe(true);
  });

  it("uses a dedicated return approval permission instead of invoice cancellation", () => {
    expect(permissionDefinitions.some(({ code }) => code === "sales_return_approve")).toBe(true);
    expect(hasPermission("STAFF", { sales_return_approve: true }, "sales_return_approve")).toBe(true);
    expect(canAccessPath("STAFF", { sales_return_approve: true }, "/returns")).toBe(true);
    expect(canAccessPath("STAFF", { sales_cancel: true }, "/returns")).toBe(false);
  });

  it("merges role grants with per-employee overrides for effective permission counts", () => {
    expect(effectivePermissionMap(
      { page_returns_view: true, sales_cancel: false },
      { sales_return_approve: true, sales_cancel: true }
    )).toEqual({
      page_returns_view: true,
      sales_cancel: true,
      sales_return_approve: true,
    });
  });

  it("grants the system owner every defined permission regardless of the stored permission map", () => {
    const disabledPermissions = Object.fromEntries(permissionDefinitions.map(({ code }) => [code, false]));

    for (const { code } of permissionDefinitions) {
      expect(hasPermission("ADMIN", disabledPermissions, code)).toBe(true);
    }
  });

  it("drops legacy permission keys while preserving current grants", () => {
    expect(normalizePermissionMap({
      page_sales_view: true,
      page_quotes_view: true,
      sales_cancel: false,
    })).toEqual({
      page_sales_view: true,
      sales_cancel: false,
    });
  });
});