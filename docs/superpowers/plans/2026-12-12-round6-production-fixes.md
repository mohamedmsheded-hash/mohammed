# Round 6 Production Fixes Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Fix the ordered Round 6 production defects without regressing the verified Round 5 behavior.

**Architecture:** Keep fixes at the owning boundary: permission catalog/server/RPC for return authorization, component validation/state for employee and return dialogs, pure statement helpers for reconciliation, server actions for privileged approver names, and audit display for activity references.

**Tech Stack:** Next.js 15, React 19, TypeScript, Supabase/Postgres, Vitest.

**Spec:** User Round 6 request in the current conversation.

## Global Constraints

- Preserve verified Round 5 behavior: per-employee permission save, customer statement running balance, return flow, return success/reset, invoice return columns, and fully-returned filtering.
- Every refusal or failure shown to the user must have an Arabic message.
- Do not guess the credit-settled return business rule; expose the current behavior and resulting balance before confirmation.
- Report the changed file and line for every change.

## Task 1: Returns Permission

**Files:**

- Modify: `src/lib/auth/permissions.ts`
- Modify: `src/lib/supabase/auth.ts`
- Modify: `src/server/actions/returns.ts`
- Modify: `src/app/returns/page.tsx`
- Modify: `src/app/sales/page.tsx`
- Modify: `supabase/migrations/<generated-round6-migration>.sql`
- Test: `tests/unit/permissions.test.ts`

- [ ] Add `sales_return_approve` to the permission catalog and route action list.
- [ ] Gate `/returns` create form and sales-page return buttons on `sales_return_approve`.
- [ ] Check `sales_return_approve` in `processSalesReturn` and change the RPC wrapper check.
- [ ] Run the permission test and the focused TypeScript check.

## Task 2: Employee Creation Phone Validation

**Files:**

- Modify: `src/app/users/employee-access-manager.tsx`
- Test: add a focused component or validation test if the current test setup supports it.

- [ ] Keep the DOM required constraint but intercept invalid events and show an Arabic field message.
- [ ] Clear the field message when the phone is edited.
- [ ] Run the focused test/check.

## Task 3: Customer Opening Balance

**Files:**

- Modify: `src/lib/customer-statement.ts`
- Modify: `src/app/customers/page.tsx`
- Test: `tests/unit/customer-statement.test.ts`

- [ ] Add an `OPENING` row whenever `headerBalance - documentNet` is non-zero.
- [ ] Render the opening row at the top with the correct debit/credit side and running balance.
- [ ] Run the customer statement test.

## Task 4: Activity References

**Files:**

- Modify: `src/lib/audit-display.ts`
- Modify: `src/app/activity/page.tsx`
- Test: `tests/unit/audit-display.test.ts`

- [ ] Merge old/new audit values for summary generation.
- [ ] Accept `original_invoice_number` as the return reference fallback.
- [ ] Run the audit display test.

## Task 5: Approver Names and Effective Permission Count

**Files:**

- Modify: `src/server/actions/returns.ts`
- Modify: `src/app/returns/page.tsx`
- Modify: `src/server/actions/users.ts`
- Modify: `src/app/users/employee-access-manager.tsx`
- Test: `tests/unit/permissions.test.ts`

- [ ] Fetch approver names through a privileged server action and show Arabic failure text.
- [ ] Compute effective employee permission maps by merging role permissions and individual overrides.
- [ ] Count effective grants in the employee badge.

## Task 6: Return Invoice and Dialog State

**Files:**

- Modify: `src/app/returns/page.tsx`
- Test: `tests/unit/sales-quantity.test.ts`

- [ ] Filter invoices whose lines have no remaining quantity.
- [ ] Show an Arabic empty-line explanation for stale selections.
- [ ] Close the dialog after success and show the success toast.
- [ ] Preserve quantity typed before a line is selected, then recompute the refund total.

## Task 7: Access-Denied Sign-Out

**Files:**

- Modify: `src/app/access-denied/page.tsx`
- Test: focused TypeScript check.

- [ ] Use local sign-out and normal-page server cookie cleanup, then redirect immediately.

## Task 8: Credit Settlement Warning

**Files:**

- Modify: `src/app/returns/page.tsx`
- Test: focused component/check.

- [ ] For `CREDIT` settlement, show the current customer balance and projected balance before confirmation.
- [ ] Warn that a customer with no debt will receive credit instead of a debt deduction.
- [ ] Do not change the existing business rule.

## Task 9: Final Validation and Production

**Files:**

- No source edits beyond the tasks above.

- [ ] Run focused tests, full Vitest suite, TypeScript check, and production build.
- [ ] Apply the Supabase migration and verify the RPC permission check.
- [ ] Deploy Vercel production and perform live browser smoke tests.
- [ ] Verify Round 5 regressions and Round 5 P2-1 custom role header.
