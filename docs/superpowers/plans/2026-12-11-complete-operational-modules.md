# Complete Operational ERP Modules Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Complete quotations/reservations, delivery, and sales returns so their screens read and save real approved data through existing Supabase tables and RPCs.

**Architecture:** Reuse existing `quotations`, `reservations`, `delivery_orders`, `drivers`, `vehicles`, `sales_returns`, and related RPCs. Convert the three stub pages to real client data loaders using `useInstantQuery`, and add narrow server actions where direct writes need permission checks or atomic validation.

**Tech Stack:** Next.js 15, React 19, Supabase SSR/Data API/RPC, Zod, Vitest.

**Spec:** User request to make every incomplete operational module functional and run a full test.

## Global Constraints
- Do not invent or bypass accounting stock, return, or invoice invariants.
- Save only tenant-visible records and enforce existing permission functions in server actions.
- Keep destructive or financial actions in existing atomic RPCs where available.
- No production test transaction may be created during browser verification.

## Review Focus
- Reject delivery quantities above an approved invoice line; existing RPC owns this invariant.
- Reject returns above historical delivered/sold quantities or duplicate prior returns; existing RPC owns this invariant.
- Reject cash returns without an active cashbox and preserve historical COGS.
- Show empty states without crashing when a reference table has no rows.
- Preserve organization isolation in every list and mutation.

---

### Task 1: Activate quotations and reservations
**Files:**
- Modify: `src/app/quotes/page.tsx`
- Modify: `src/server/actions/sales.ts`
- Test: `tests/unit/`

- [ ] **Step 1:** Replace stub quotation state with Supabase-backed quotations and active reservations.
- [ ] **Step 2:** Enable creation of quotations using an existing atomic document-number pattern and direct validated insert.
- [ ] **Step 3:** Add quotation status actions and link active reservations to their existing detail/convert workflow.
- [ ] **Step 4:** Run focused unit checks and build validation.

### Task 2: Activate delivery
**Files:**
- Modify: `src/app/delivery/page.tsx`
- Modify: `src/server/actions/delivery.ts`
- Test: `tests/unit/`

- [ ] **Step 1:** Load delivery orders, invoice references, drivers, vehicles, and invoice lines from Supabase.
- [ ] **Step 2:** Build real create form values and call `createDeliveryOrder` with line quantities derived from approved invoice lines.
- [ ] **Step 3:** Call `updateDeliveryStatus` for dispatch and delivered/POD transitions.
- [ ] **Step 4:** Run focused tests and build validation.

### Task 3: Activate sales returns
**Files:**
- Modify: `src/app/returns/page.tsx`
- Modify: `src/server/actions/returns.ts`
- Test: `tests/unit/`

- [ ] **Step 1:** Load approved invoices and their lines, prior returns, active cashboxes, and existing sales-return records.
- [ ] **Step 2:** Build a real return form that chooses original line and quantity, with damaged-good and refund options.
- [ ] **Step 3:** Call `processSalesReturn` only for valid validated inputs and surface RPC errors.
- [ ] **Step 4:** Run focused tests and build validation.

### Task 4: Full verification and deployment
**Files:**
- Verify source and migrations
- Test: `pnpm test`, `pnpm lint`, `pnpm build`
- Deploy: `supabase db push`, `vercel --prod`

- [ ] **Step 1:** Run unit and database tests available locally.
- [ ] **Step 2:** Start the app and verify desktop/mobile flows without creating production transactions.
- [ ] **Step 3:** Push Supabase migrations if required; none are expected for these existing-table integrations.
- [ ] **Step 4:** Deploy to Vercel production and run a production read-only smoke test.
