# Round 17 Reports Implementation Plan

> **For agentic workers:** Implement each task with a focused test or validation before moving on. Do not commit unless requested.

**Goal:** Make reports accurate, load-safe, accessible, usable on phones, and available as both a clean print page and a real downloadable PDF.

**Architecture:** Keep report data in a typed client snapshot created from the currently loaded state. Render the same report-document component in the reports screen and `/reports/print`; transfer the snapshot to the new print tab and send it to an authenticated PDF route that renders that component with server-side Chromium. Disable both actions while data is loading, invalid, or failed.

**Tech Stack:** Next.js 15 App Router, React, TypeScript, Supabase SSR, Zod, `puppeteer-core` with `@sparticuz/chromium`.

**Spec:** User request, Round 17 parts 1 and 2, supplied 2026-12-13.

## Global Constraints

- The active report type and its period, columns, title, totals, and data must determine both outputs.
- Never export placeholder or zero-default data after a load failure.
- Keep screen and print/PDF content on one shared report-document component.
- Use A4, 10 mm margins, repeating table headings, and landscape for reports wider than seven columns.
- At 390 px, report tables must become labeled stacked cards with no horizontal page overflow.
- Currency formatting is global: grouped number, leading minus where applicable, and `ج.م.` after the number.
- Do not add a Supabase migration unless inspection proves a schema change is necessary.

## Review Focus

- A failed or partial Supabase load must leave print and PDF disabled with an explanation.
- A snapshot from one tab or period must never be rendered as another report type.
- Negative stock and customer credit-limit breaches must be explicit warnings.
- Duplicate saved snapshots must remain distinguishable by creation time and short ID.
- Arabic numbers, dates, and signed values must preserve readable bidirectional order.

---

### Task 1: Shared formatting and report model

**Files:** `src/lib/utils.ts`, `tests/unit/utils.test.ts`, new `src/lib/reports.ts`, new `tests/unit/reports.test.ts`.

- [ ] Test currency ordering, grouping, and negative sign.
- [ ] Add typed report schemas/models and pure helpers for period titles, table totals, zero-row detection, warning flags, and file names.
- [ ] Test each report type and period mapping, including custom dates and debt totals.
- [ ] Run the focused Vitest files.

### Task 2: Data readiness and report snapshot

**Files:** `src/app/reports/page.tsx`.

- [ ] Track load errors instead of replacing failed datasets with empty arrays; preserve invoice fallback only when the legacy query succeeds.
- [ ] Prevent stale requests from marking newer query state ready.
- [ ] Derive one report snapshot from the current active tab and period; show loading and failure states and disable exports unless valid data is ready.
- [ ] Add day totals, stock totals, negative-balance warnings, receivables total, per-customer over-limit warnings, snapshot time and short ID.

### Task 3: Shared report document and output routes

**Files:** new `src/components/reports/report-document.tsx`, new `src/app/reports/print/page.tsx`, new `src/app/api/reports/pdf/route.ts`, `package.json`, `pnpm-lock.yaml`.

- [ ] Render all report variants from the same semantic document component, with per-type columns, KPIs, captions, totals, and period/header metadata.
- [ ] Open the clean print route with `type`, `start`, and `end`; transfer the exact current snapshot with a ready/message handshake.
- [ ] Add authenticated PDF POST handling, schema/size validation, PDF response filename from the report type and period, and server-side rendering of the shared document.
- [ ] Ensure only one print control is visible on the standalone page and generate A4 output with repeated headings and landscape for more than seven columns.

### Task 4: Responsive report experience and accessibility

**Files:** `src/app/reports/page.tsx`, `src/app/globals.css`, `src/app/layout.tsx` if route metadata requires it.

- [ ] Use a compact page header, one-row scrollable report chips, one compact action group, and collapsed calendar controls.
- [ ] Convert data tables to labeled cards on small screens; add zero-row toggle, sticky table headings, zebra rows, and aligned totals.
- [ ] Associate date labels and validation; expose selected/pressed states, loading/results announcements, focus, captions, and report headings.
- [ ] Verify contrast and bidi isolation for Arabic dates, currency, and signed values.

### Task 5: Verification and release

**Files:** focused report tests and any generated audit artifacts.

- [ ] Run targeted tests, lint, and production build.
- [ ] Verify all five audit periods plus calendar, stock, and debt outputs at desktop and 390 px; verify load failure and negative stock.
- [ ] Deploy the validated application to Vercel production; confirm the new routes respond and no database migration is needed.