# Production ERP Hotfix Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Resolve the confirmed production report query failure and browser load errors, then deploy the validated current workspace.

**Architecture:** Add the missing nullable-free boolean invoice-line flag with a safe `false` default, so existing rows retain current report behavior. Stop shell bootstrap from querying organization and branch data for anonymous visitors, and point Next.js icon metadata at the existing public SVG. Keep incomplete transactional modules disabled.

**Tech Stack:** Next.js 15, Supabase PostgreSQL, Vercel, Vitest.

**Spec:** Production QA findings from 2026-12-11 and `docs/OPEN_QUESTIONS.md`.

## Global Constraints

- Do not create, update, or delete business records in production during validation.
- Preserve existing user changes in the worktree.
- Do not enable quotes, delivery, or returns persistence in this hotfix.
- Apply schema changes through a versioned Supabase migration.
- Deploy the current workspace only after build, lint, and focused browser checks pass.

## Review Focus

- Existing invoice lines receive `is_superseded = false` and remain included in reports.
- Anonymous login requests do not query `branches` or `organizations`.
- The existing SVG icon is served without a favicon 404.
- The sales-invoice report query succeeds against the production schema.

---

### Task 1: Repair report schema contract

**Files:**

- Create: `supabase/migrations/20261211150005_add_invoice_line_superseded.sql`
- Modify: `src/app/reports/page.tsx` only if verification exposes another query mismatch.

- [x] Generate the migration using `supabase migration new`.
- [x] Add `is_superseded BOOLEAN NOT NULL DEFAULT FALSE` to `public.sales_invoice_lines`.
- [x] Apply it to Supabase and verify the column and report query.

### Task 2: Remove anonymous shell requests

**Files:**

- Modify: `src/components/layout/shell-context.tsx`

- [x] Return before organization/branch queries when `auth.getUser()` has no user.
- [x] Verify the unauthenticated code path returns before organization/branch queries; browser auto-sign-in prevented an isolated live check.

### Task 3: Fix the missing icon route

**Files:**

- Modify: `src/app/layout.tsx`

- [x] Reference the existing `public/icons/app-icon.svg` in Next.js metadata.
- [x] Verify the icon responds successfully in a browser.

### Task 4: Validate and deploy

**Files:** None.

- [x] Run tests, lint, and production build.
- [x] Deploy the current workspace to Vercel production; deployment `dpl_D8NC6tuj1b4Qn9EinpT5XV4efkQa` is Ready.
- [x] Verify the report query returns `200` against the migrated production database, then verify post-deploy login redirect, no anonymous organization/branch requests, and icon responses without submitting forms.
