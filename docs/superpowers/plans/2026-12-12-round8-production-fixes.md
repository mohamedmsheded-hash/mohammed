# Round 8 Production Fixes Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Correct return-date attribution, preserve production data safety, and verify sales, return, printing, permissions, and backup behavior.

**Architecture:** The shared `src/lib/daily-sales.ts` helper will own return attribution and receive each return's original invoice date. Data loaders in dashboard and reports will fetch that joined invoice date; UI-only precision and duplicated-preview fixes stay local.

**Tech Stack:** Next.js, React, Supabase, TypeScript, Vitest.

**Spec:** User Round 8 complete list.

## Global Constraints

- A return reduces the original invoice date, never the recorded return date.
- The dashboard and reports must reconcile with the same precision.
- Cleanup is first print-only and must stop before deletion.
- No database migration is needed unless implementation reveals one.

## Review Focus

- Invoice dated Dec 10 with a Dec 12 return: Dec 10 decreases and Dec 12 does not.
- Approved invoice count remains based on invoice date, independent of returns.
- Partial and full returns do not overstate gross or net sales.
- Print output contains Arabic text, no cut columns, and no blank trailing page.

---

### Task 1: Shared Sales Date Attribution

**Files:**
- Modify: `src/lib/daily-sales.ts`
- Modify: `src/app/page.tsx`
- Modify: `src/app/reports/page.tsx`
- Test: `tests/unit/daily-sales.test.ts`

- [ ] Add an invoice-date return attribution test and run it failing.
- [ ] Change the shared helper so returns use `original_invoice_date`.
- [ ] Update dashboard and reports loaders to join the original invoice date.
- [ ] Run unit tests and reconcile dashboard/report totals.

### Task 2: Cleanup Dry-Run Script

**Files:**
- Create: `scripts/cleanup-round8-dry-run.ts`
- Modify: `package.json`

- [ ] Identify named test invoices, users, role, and returns.
- [ ] Print counts and totals by category and stop.
- [ ] Prohibit delete or mutation operations.
- [ ] Send the generated list for approval before cleanup execution.

### Task 3: P1 and P2 Operational Checks

**Files:**
- Inspect: `src/server/actions/returns.ts`
- Inspect: `supabase/migrations/20261121000003_returns_and_delivery_rpcs.sql`
- Modify: invoice, return, and report print CSS as needed.
- Modify: `src/lib/auth/permissions.ts`
- Modify: `src/app/users/employee-access-manager.tsx`

- [ ] Verify stock movement, cost layer, and cash movement behavior on one controlled return.
- [ ] Check invoice, return receipt, and report printing.
- [ ] Add Arabic descriptions for all permission catalog entries.

### Task 4: P3 UI Precision

**Files:**
- Modify: `src/app/reports/page.tsx`
- Modify: `src/app/returns/page.tsx`

- [ ] Remove calendar rounding for net sales.
- [ ] Remove the duplicate projected-credit label while preserving the live preview.

### Task 5: Validation and Deployment

- [ ] Run unit tests, lint, and production build.
- [ ] Reconcile dashboard and reports in production.
- [ ] Deploy to Vercel if validation passes.
