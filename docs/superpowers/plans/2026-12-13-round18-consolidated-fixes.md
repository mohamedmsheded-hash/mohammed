# Round 18 Consolidated Fixes Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Fix the verified Round 18 data integrity, auditability, and output correctness defects without changing or deleting existing test records.

**Architecture:** Keep PostgreSQL RPCs atomic for stock and financial mutations; use existing `stock_movements` and `inventory_cost_layers` as the shared ledger sources; keep Next.js server actions as permission and presentation boundaries. Add explicit UI state for inactive products, cancelled documents, report snapshots, and successful or failed mutations.

**Tech Stack:** Next.js 15, React 19, Supabase/PostgreSQL, Zod, Vitest, Vercel.

**Spec:** The Round 18 consolidated verification report supplied in the user request.

## Global Constraints

- Do not delete or revert any existing production record, including QA fixtures and the supplied cement product.
- Every stock movement quantity is stored in the product base unit.
- Missing conversion factors reject the mutation with an Arabic error.
- Failed writes show the rejected quantity/current balance and stale success or error UI is cleared.
- Report print URLs must render independently from URL parameters and a persisted request snapshot.

## Review Focus

- A 0.05-ton return must create 1.00 base-unit bag movement and one cost-layer correction.
- A manual adjustment must create both ledger movement and available cost-layer quantity.
- A transfer must create paired IN/OUT movements and visible audit details.
- Deactivated and reactivate paths must preserve exact product/history rows.
- A negative or over-limit mutation must remain unchanged and return Arabic validation text.

---

### Task 1: Product Inactive State

**Files:**

- Modify: `src/server/actions/products.ts`
- Modify: `src/app/products/page.tsx`
- Test: `tests/unit/products.test.ts`

- [ ] **Step 1:** Add a `reactivateProductAction` with organization and permission checks.
- [ ] **Step 2:** Query `/products` with active and inactive rows and add status/search filtering.
- [ ] **Step 3:** Add visible inactive count and reactivate controls on phone and desktop rows.
- [ ] **Step 4:** Run `pnpm test -- tests/unit/products.test.ts` and build.

### Task 2: Base-Unit Stock Mutations

**Files:**

- Modify: `src/server/actions/inventory.ts`
- Modify: `src/server/actions/returns.ts`
- Add/modify: migration in `supabase/migrations/`
- Test: `tests/unit/conversions.test.ts`

- [ ] **Step 1:** Convert adjustment and transfer quantities through product/base-unit conversions before any write.
- [ ] **Step 2:** Reject missing conversion factors and subtract over available balance in Arabic.
- [ ] **Step 3:** For manual additions, create or restore a matching cost layer in the selected warehouse.
- [ ] **Step 4:** Add paired transfer audit payload fields and clear stale toast state.
- [ ] **Step 5:** Run unit tests, build, and database migration verification.

### Task 3: Invoice and Returns Integrity

**Files:**

- Modify: `src/server/actions/sales.ts`
- Modify: `src/app/sales/new/page.tsx`
- Modify: `src/server/actions/returns.ts`
- Migration RPC fixes in `supabase/migrations/`
- Tests in `tests/unit/returns.test.ts`

- [ ] **Step 1:** Reject net invoice total at or below zero before approval and do not clamp discounts silently.
- [ ] **Step 2:** Convert sales-return entered quantities to base-unit stock movements and cost-layer quantities.
- [ ] **Step 3:** Keep credit-limit behavior and remove duplicate full-stop composition.
- [ ] **Step 4:** Run unit tests and build.

### Task 4: Expense and Supplier Cancellation

**Files:**

- Modify: `src/app/expenses/page.tsx`
- Modify: `src/server/actions/finance.ts`
- Modify: purchase/supplier detail pages and actions
- Add migration/functions for cancellation and attachment storage if required

- [ ] **Step 1:** Add expense detail, attachment upload, and cancellation with reversal reason.
- [ ] **Step 2:** Add cancel actions for goods receipts and supplier returns that reverse stock and supplier balances.
- [ ] **Step 3:** Add supplier return list and opening balance/totals/date/print/export statement output.
- [ ] **Step 4:** Run tests and build.

### Task 5: Reports, Print, and Exports

**Files:**

- Modify: `src/app/reports/page.tsx`
- Modify: `src/app/reports/print/page.tsx`
- Modify: `src/app/api/reports/pdf/route.ts`
- Modify: `src/server/actions/reports.ts`
- Modify: `src/app/excel/page.tsx`
- Modify: `src/app/purchases/page.tsx`
- Add: API route for report snapshot/version marker

- [ ] **Step 1:** Persist report document by `requestId` or reconstruct from server parameters; remove waiting-only state.
- [ ] **Step 2:** Add warehouse/scrap breakdown to stock reports and movement audit payload rendering.
- [ ] **Step 3:** Rename or implement real XLSX exports and expose `/api/version` build marker.
- [ ] **Step 4:** Run report unit tests, build, and live HTTP checks.

### Task 6: P2 Output and Interaction Cleanup

**Files:**

- Modify: sales, customers, home, purchases, reports, inventory, and access-denied UI pages
- Modify: shared formatting utilities

- [ ] **Step 1:** Centralize quantity formatting and fix total labels/duplicate empty states/custom-date title behavior.
- [ ] **Step 2:** Move sales/customer lists ahead of KPI walls and raise chip targets to at least 32px.
- [ ] **Step 3:** Correct paging labels, Arabic customer search normalization, purchase prefill/buttons, and access-denied route back.
- [ ] **Step 4:** Run unit tests and build.
