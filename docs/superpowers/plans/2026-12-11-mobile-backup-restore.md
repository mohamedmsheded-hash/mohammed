# Mobile and Safe Restore Implementation Plan

> **For agentic workers:** This plan is executed natively in the current session per the user's explicit request. Steps use checkbox syntax for tracking.

**Goal:** Make the ERP practical on phones and add a safe restore flow that imports only records missing from the current organization.

**Architecture:** Add a permission-filtered mobile bottom bar and compact invoice/reservation cards while preserving desktop tables. Restore exported JSON through tenant-scoped, bounded batches using conflict-ignore inserts; keep raw PostgreSQL disaster recovery separate and refuse populated targets rather than dropping existing objects.

**Tech Stack:** Next.js 15, React 19, Supabase JS, TypeScript, Vitest, Playwright.

**Spec:** User request in chat (2026-12-11): realistic data, easy use, missing-only restore, and phone-first experience.

## Global Constraints

- Preserve all existing workspace edits and production business records.
- Do not create test transactions or apply demo data to the live Supabase project.
- JSON restore is restricted to the signed-in user's organization and must never overwrite rows.
- PostgreSQL disaster restore must fail closed on a non-empty target; never use `pg_restore --clean`.
- No database schema migration is expected.

## Review Focus

- Cross-organization backup files are rejected before writes; assert in a server-action test.
- Duplicate IDs are skipped and generated columns are excluded; assert in restore-plan tests.
- Partial restores can be retried without overwriting prior rows; assert conflict-ignore behavior in the bounded import action.
- Database restore refuses non-empty targets; assert preflight and restore arguments contain no destructive flags.
- Mobile content does not overflow a 390px viewport; verify with Playwright and inspect document scroll width.

---

### Task 1: Mobile navigation and sales ergonomics

**Files:**
- Create: `src/components/layout/mobile-nav.tsx`
- Modify: `src/components/layout/app-shell.tsx`
- Modify: `src/app/sales/page.tsx`
- Modify: `src/app/inventory/page.tsx`
- Modify: `src/components/pwa/pwa-register.tsx`
- Test: browser checks at 390px and desktop width

- [x] Add a fixed five-destination mobile bar (home, sales, inventory, finance, menu), filtering routes through current permissions.
- [x] Reserve bottom safe-area space and retain the existing desktop sidebar.
- [x] Render sales invoices and reservations as compact cards on small screens; keep current tables for desktop.
- [x] Render stock balances as compact cards on small screens and make inventory filters/actions fit phone widths.
- [x] Keep PWA prompts clear of the mobile bar and hide the bar while the drawer is open.
- [x] Verify phone settings restore controls and desktop inventory table in production browser.

### Task 2: Organization-scoped missing-only JSON restore

**Files:**
- Create: `src/server/services/backup-restore.ts`
- Modify: `src/server/actions/settings.ts`
- Modify: `src/app/settings/page.tsx`
- Create: `tests/unit/backup-restore.test.ts`

- [x] Parse the current exported backup format and flatten nested relations into dependency-ordered batches.
- [x] Validate same-organization ownership and admin permission; insert batches with conflict-ignore semantics and strip generated columns.
- [x] Add JSON file selection, explicit confirmation, progress/results, and keep the existing download action.
- [x] Verify the downloaded live backup restores with 0 inserted and 16,318 existing rows skipped.

### Task 3: Non-destructive local database recovery and realistic simulation

**Files:**
- Modify: `scripts/restore-local.ts`
- Modify: `scripts/e2e-simulation.ts`
- Modify: `tests/unit/backup.test.ts`

- [x] Remove `--clean`; add a target emptiness preflight covering non-system schemas and fail before restore when rows exist.
- [x] Update the simulation with realistic sample counterparties, EGP values, and dates spread across multiple months; retain its no-database guarantee.
- [x] Verify restore arguments are non-destructive and simulation output remains explicitly illustrative.

### Task 4: Validate and deploy

**Files:** No new files.

- [x] Run focused unit tests, full tests, lint, and production build.
- [x] Verify production restore rejection, idempotent full-backup replay, phone layouts, and desktop table rendering.
- [x] Deploy the validated app to Vercel production.

## Verification Notes

- The live JSON backup round-trip inserted 0 rows, skipped 16,318 existing rows, and recorded one restore audit event; key table counts remained unchanged.
- PostgreSQL `pg_dump`/`pg_restore` could not be exercised because `DATABASE_URL`, `BACKUP_ENCRYPTION_KEY`, and `RESTORE_DATABASE_URL` are not configured locally. Its arguments are covered by unit tests; do not describe the local recovery path as a completed live restore drill.
- Existing production business data was preserved. Realistic names, amounts, and spaced dates were added to the no-database training simulation only.
