# Page and Action Permissions Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give the owner/ADMIN role unrestricted access and give every employee role or individual account independent page-view and page-action permissions.

**Architecture:** Use the existing `roles.permissions_json` and `profiles.permission_overrides_json` model. Keep `ADMIN` as the owner/manager role and make all checks use it as full access. Expand permission definitions with explicit read-only/edit keys, derive route access from page-view plus approved actions, and enforce actions in server actions/RLS.

**Tech Stack:** Next.js, React, Supabase PostgreSQL/RLS, TypeScript, Zod, Vitest.

**Spec:** User requirement: owner/manager full access, multiple owners/managers allowed through `ADMIN`, normal employees can read or edit per page and per action, direct API/Server Action attempts must be denied.

## Global Constraints

- `ADMIN` means owner and manager and grants all permissions.
- A normal account must require the matching page permission to view a route.
- A normal account must require the matching action permission to mutate data in that page.
- Hidden UI controls are insufficient; server actions and database policies remain authoritative.
- No database migration is required unless a missing permission column/policy is found.

## Review Focus

- Owner access: `ADMIN` sees every route and every action. Test with `canAccessPath` and `hasPermission`.
- Read-only employee: page view is true and mutation keys are false. Test route access and action denial.
- Edit employee: mutation key is true but page view is false. Page view must take precedence; route stays denied.
- Multiple owners: more than one profile can hold `ADMIN` and receive unrestricted access.
- Unknown permissions: role/employee editors reject keys outside the permission registry.

---

### Task 1: Define page/view/action permission model

**Files:**
- Modify: `src/lib/auth/permissions.ts`
- Test: `tests/unit/permissions.test.ts`

- [ ] **Step 1:** Add explicit page read and edit permission helpers while preserving existing action codes.
- [ ] **Step 2:** Make `canAccessPath` require `page_*_view`; retain action-only fallback only for legacy routes that have no view key.
- [ ] **Step 3:** Make `hasPermission` return true for `ADMIN`.
- [ ] **Step 4:** Run `pnpm test -- tests/unit/permissions.test.ts`.

### Task 2: Improve role and employee editor grouping

**Files:**
- Modify: `src/app/users/employee-access-manager.tsx`
- Modify: `src/lib/auth/permissions.ts`

- [ ] **Step 1:** Group permissions as page access and page actions.
- [ ] **Step 2:** Add read/edit controls where edit is selected only with page view.
- [ ] **Step 3:** Label `ADMIN` as owner/manager and keep it independent of role permissions.
- [ ] **Step 4:** Verify build and employee management page render.

### Task 3: Preserve server and database enforcement

**Files:**
- Verify: `src/lib/supabase/auth.ts`
- Verify: `src/server/actions/users.ts`
- Verify: `supabase/migrations/20261128133629_secure_erp_tenant_access.sql`

- [ ] **Step 1:** Verify direct server actions call `hasPermission` for mutations.
- [ ] **Step 2:** Verify user management actions allow only `ADMIN` or `admin_manage_users` callers.
- [ ] **Step 3:** Verify RLS remains tenant-scoped and permission-scoped.

### Task 4: Browser verification

**Files:**
- Browser: `/users`
- Browser: production reports and restricted module routes

- [ ] **Step 1:** Sign in as owner and verify every route and user-management action is available.
- [ ] **Step 2:** Create or configure a read-only employee and verify route access is limited and edit controls are hidden.
- [ ] **Step 3:** Attempt direct navigation to denied routes and confirm `/access-denied`.
- [ ] **Step 4:** Test adding a second account under `ADMIN` and verify full access.
