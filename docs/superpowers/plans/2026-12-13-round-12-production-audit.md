# Round 12 Production Audit Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Implement the Round 11 production audit fixes in priority order without adding unrelated missing features.

**Architecture:** Keep Next.js client pages and server actions as the ownership boundaries. Move derived sales completeness and stock availability into client-side helpers/state, change the return RPC to calculate gross refund from the original invoice line VAT snapshot, and use shared dialog/button/layout primitives for accessible responsive behavior.

**Tech Stack:** Next.js 15, React 19, TypeScript, Tailwind CSS, Supabase/Postgres, Vitest.

**Spec:** User request in the Round 12 conversation; Round 11 audit findings in the preceding conversation.

## Global Constraints

- Preserve Arabic RTL UI copy and use Arabic server-action feedback.
- Never navigate away after a failed server action.
- Do not invent accounting data or call a text note a signature.
- Do not implement the unrelated missing features listed in Round 11.
- Keep migrations additive and preserve existing RPC security/authorization behavior.
- Use existing `PanelDialog`, `Button`, and `StatCard` abstractions where practical.
- Maintain WCAG 2.2 AA behavior for labels, live regions, focus, dialogs, tables, and touch targets.

## Review Focus

- Empty sales form: no preselected customer, warehouse, payment method, product, quantity, or price.
- Approval gate: disabled until required fields, positive quantities, valid precision, and available stock are complete.
- Failed server actions: feedback remains visible inline and the current page remains mounted.
- Return VAT: gross refund equals original net plus VAT for the returned quantity.
- Short mobile/landscape viewports: dialog actions remain reachable and bottom navigation cannot intercept dialog taps.
- Shift close: refuse when no real open session exists; never fabricate an opening timestamp.
- Delivery proof: capture a real signature or label the record as a note rather than proof of delivery.

---

### Task 1: Empty and Validated Sales Form

**Files:**
- Modify: `src/app/sales/new/page.tsx`
- Test: `tests/unit/sales-form.test.ts`

**Interfaces:**
- Consumes: existing `ProductOption`, `CustomerOption`, `FormLineItem` types and `quantityFitsUnitPrecision`.
- Produces: `isSalesFormComplete` helper and a line state with no default product or quantity.

- [ ] **Step 1: Add failing tests for empty initial state and approval eligibility.**

```ts
describe("sales form completeness", () => {
  it("does not permit approval with no customer, warehouse, product, quantity, or price", () => {
    expect(isSalesFormComplete({ ... })).toBe(false);
  });

  it("permits approval only when all required fields and stock are valid", () => {
    expect(isSalesFormComplete({ ... })).toBe(true);
  });
});
```

- [ ] **Step 2: Run `pnpm vitest run tests/unit/sales-form.test.ts` and verify it fails before implementation.**
- [ ] **Step 3: Add a pure `isSalesFormComplete` helper and initialize customer, warehouse, payment method, and lines to empty values.**
- [ ] **Step 4: Add explicit empty placeholders to selects and ensure the approval button uses the helper.**
- [ ] **Step 5: Run the focused test and the sales form TypeScript/lint check.**

### Task 2: Persistent Sales Action Feedback

**Files:**
- Modify: `src/app/sales/new/page.tsx`
- Test: `tests/unit/sales-action-feedback.test.ts`

**Interfaces:**
- Consumes: `createSalesInvoiceDraft`, `approveSalesInvoice`, `createReservationAction` results.
- Produces: a persistent `actionFeedback` state with `kind`, `message`, and `field`/control context.

- [ ] **Step 1: Add failing tests for preserving approval failures and not navigating after failure.**
- [ ] **Step 2: Run the focused test and verify failure before implementation.**
- [ ] **Step 3: Replace alert-based sales server-action feedback with inline Arabic status/error content beside the relevant control.**
- [ ] **Step 4: Keep the invoice on screen when draft creation succeeds but approval fails.**
- [ ] **Step 5: Run focused tests and lint the touched page.**

### Task 3: Per-Line Available Stock

**Files:**
- Modify: `src/app/sales/new/page.tsx`
- Test: `tests/unit/sales-stock.test.ts`

**Interfaces:**
- Consumes: `stock_movements`, `reservations`, and `reservation_lines` for the selected warehouse.
- Produces: `availableStockByProduct` and a per-line available-stock message/warning.

- [ ] **Step 1: Add failing tests for physical minus reservations, including zero stock and unit conversion.**
- [ ] **Step 2: Run the focused test and verify failure before implementation.**
- [ ] **Step 3: Load and aggregate stock per selected warehouse/product and render per-line availability when a product is selected.**
- [ ] **Step 4: Block submission and show an inline warning when quantity exceeds available stock.**
- [ ] **Step 5: Run focused tests and lint the touched page.**

### Task 4: VAT-Inclusive Return Refund RPC

**Files:**
- Create: `supabase/migrations/<generated-by-supabase-migration-new>.sql`
- Modify: `src/app/returns/page.tsx`
- Modify: `src/server/actions/returns.ts`
- Test: `tests/unit/returns.test.ts`
- Test: `supabase/tests/returns_vat.sql`

**Interfaces:**
- Consumes: `sales_invoice_lines.vat_amount`, `vat_rate_snap`, `entered_quantity`, and `unit_price_snap`.
- Produces: `sales_return_lines.total_refund` and `sales_returns.total_refund_amount` equal to original gross paid for the returned quantity.

- [ ] **Step 1: Extend the return unit test to assert gross refund including VAT and add a database test fixture for a 210.50 net / 29.47 VAT line.**
- [ ] **Step 2: Run the focused tests and verify failure before implementation.**
- [ ] **Step 3: Generate the migration filename with `supabase migration new`; replace the return RPC calculation with a proportional VAT-inclusive refund while retaining authorization and all existing invariants.**
- [ ] **Step 4: Show net, VAT, and gross refund in the return dialog and include the VAT amount in the action payload/result display.**
- [ ] **Step 5: Run focused unit tests, database tests, migration lint/advisors, and the affected TypeScript/lint checks.**

### Task 5: Invoice and Return Dialog Layouts

**Files:**
- Modify: `src/app/sales/[id]/page.tsx`
- Modify: `src/app/returns/page.tsx`
- Modify: `src/components/ui/panel-dialog.tsx`

**Interfaces:**
- Consumes: existing `PanelDialog` props.
- Produces: bounded, internally scrollable dialogs and keyboard-focusable horizontal overflow regions.

- [ ] **Step 1: Add a scroll wrapper around invoice items and make the wrapper keyboard-focusable with a label.**
- [ ] **Step 2: Bound both return dialogs to the viewport and make their content region scroll independently.**
- [ ] **Step 3: Keep close and action controls reachable in landscape and ensure dialogs sit above the mobile navigation.**
- [ ] **Step 4: Run lint/type checks and a narrow Playwright viewport verification at 360x640 and 844x390.**

### Task 6: Reports Phone Layout

**Files:**
- Modify: `src/app/reports/page.tsx`

**Interfaces:**
- Consumes: existing calendar day/activity calculations.
- Produces: responsive calendar cells, stacked phone KPI tiles, and wrapping day-detail/tab text.

- [ ] **Step 1: Remove the 620px calendar minimum and replace fixed cell widths/heights with responsive constraints.**
- [ ] **Step 2: Stack KPI tiles at phone widths and allow day-detail text/tabs to wrap without clipping.**
- [ ] **Step 3: Keep overflow only for genuinely wide audit/debt tables and make those regions keyboard-focusable.**
- [ ] **Step 4: Run lint/type checks and Playwright checks at 360, 390, and 412px widths.**

### Task 7: Loading States and Modal Layering

**Files:**
- Modify: `src/app/returns/page.tsx`
- Modify: `src/app/activity/page.tsx`
- Modify: `src/components/layout/app-shell.tsx`
- Modify: `src/components/layout/mobile-nav.tsx`
- Modify: `src/components/ui/stat-card.tsx`

**Interfaces:**
- Consumes: existing loading booleans.
- Produces: dash/skeleton values while loading and modal-aware bottom navigation.

- [ ] **Step 1: Replace zero-valued loading KPI values with a stable dash/skeleton slot.**
- [ ] **Step 2: Add persistent status/busy regions for loading completion.**
- [ ] **Step 3: Hide or inert the bottom navigation whenever a modal is open, using a shared modal state or a high-level `data-modal-open` contract.**
- [ ] **Step 4: Run focused tests and viewport checks.**

### Task 8: Draft Cancellation Dialog

**Files:**
- Modify: `src/app/sales/[id]/page.tsx`
- Modify: `src/components/ui/panel-dialog.tsx`

**Interfaces:**
- Consumes: `cancelSalesInvoiceAction` and existing invoice state.
- Produces: a labelled required reason textarea, inline validation, and persistent action feedback.

- [ ] **Step 1: Add a draft-cancellation dialog state and reason/error state.**
- [ ] **Step 2: Replace `window.prompt` and alert feedback with the shared dialog and inline Arabic feedback.**
- [ ] **Step 3: Keep the draft visible after failure and close only after successful cancellation.**
- [ ] **Step 4: Run lint/type checks and a keyboard/modal Playwright check.**

### Task 9: Real Return Approver

**Files:**
- Modify: `src/app/returns/page.tsx`
- Modify: `src/server/actions/returns.ts`

**Interfaces:**
- Consumes: authenticated `profile.id` and `profile.full_name`.
- Produces: the actual approver name in the newly inserted return row and subsequent render.

- [ ] **Step 1: Extend `processSalesReturn` success data with `approved_by` and `approved_by_name`.**
- [ ] **Step 2: Render the returned approver name instead of the literal placeholder.**
- [ ] **Step 3: Run focused tests and lint/type checks.**

### Task 10: P3 Shared UI Cleanup

**Files:**
- Modify: `src/components/pwa/pwa-register.tsx`
- Modify: `src/components/layout/header-bar.tsx`
- Modify: `src/components/ui/button.tsx`
- Modify: `src/app/finance/page.tsx`
- Modify: `src/app/customers/page.tsx`
- Modify: `src/app/returns/page.tsx`
- Modify: `src/app/activity/page.tsx`
- Modify: `src/app/sales/page.tsx`
- Modify: `src/app/products/page.tsx`
- Modify: `src/app/purchases/page.tsx`
- Modify: `src/app/users/page.tsx`

**Interfaces:**
- Consumes: existing shared components and page data.
- Produces: 44px shared controls, labelled logout/upload, responsive list/action layouts, phone statement layout, non-clipping placeholders, and neutral ordinary balances.

- [ ] **Step 1: Move install prompt out of the header flow and add a labelled logout control.**
- [ ] **Step 2: Raise shared control minimum height to 44px and update affected icon controls.**
- [ ] **Step 3: Add an Arabic-labelled finance upload control and responsive row actions/list layouts.**
- [ ] **Step 4: Rebuild customer statement and placeholder widths for phone screens; neutralize ordinary balances.**
- [ ] **Step 5: Run lint/type checks and Playwright checks across the affected pages.**

### Task 11: Real Shift Open State and Delivery Proof Integrity

**Files:**
- Create: `supabase/migrations/<generated-by-supabase-migration-new>.sql`
- Modify: `src/server/actions/finance.ts`
- Modify: `src/app/finance/page.tsx`
- Modify: `src/app/delivery/page.tsx`
- Modify: `src/server/actions/delivery.ts`
- Test: `tests/unit/finance-shift.test.ts`
- Test: `supabase/tests/shift_delivery_integrity.sql`

**Interfaces:**
- Consumes: existing `cash_sessions` and `delivery_orders` records.
- Produces: real open-session state or refusal to close; real signature storage or a non-proof label.

- [ ] **Step 1: Add failing tests for closing without an open session and for proof-of-delivery without signature data.**
- [ ] **Step 2: Add a migration/API for opening a cash session and require an open session before close.**
- [ ] **Step 3: Add a real signature capture/upload path for delivery or change the UI/status language to “ملاحظة تسليم” and never call it proof of delivery.**
- [ ] **Step 4: Run focused tests, database tests, migration advisors, and lint/type checks.**

### Task 12: Production Validation and Deployment

**Files:**
- Modify: migration files only as generated by Supabase CLI.
- Modify: no additional application files unless validation exposes a defect.

- [ ] **Step 1: Run `pnpm test`, `pnpm lint`, and `pnpm build`.**
- [ ] **Step 2: Run Supabase migration tests and push the required migrations to production.**
- [ ] **Step 3: Run a focused Playwright mobile/desktop pass against production.**
- [ ] **Step 4: Deploy the validated application to Vercel production.**
- [ ] **Step 5: Verify the production login and the reported P0/P1 flows after deployment.**
