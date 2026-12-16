# Replace Demo Workspace With Realistic Catalog

> **For agentic workers:** The user requested autonomous execution. This plan preserves accounting history and switches the single administrator to a new clean tenant.

**Goal:** Remove generated demo records from the active workspace and replace them with a realistic Egyptian construction-material catalog, without deleting historical ledgers.

**Architecture:** Create a new organization and initial branch/warehouse, clone system roles, seed verified manufacturer/vendor records and 13 correctly-unitized catalog items with dated market references, then move the sole ADMIN profile to the new organization. Rename the old organization as an archived workspace and leave all its invoices, movements, and audit history untouched. Remove hard-coded organization UUIDs from client pages by sourcing the tenant ID from the authenticated profile context.

**Tech Stack:** Next.js 15, Supabase PostgreSQL, Supabase MCP, TypeScript, Vitest.

**Spec:** User request (2026-12-12): remove demo data and replace with real product names, realistic prices, and appropriate construction-material units.

## Global Constraints

- Never delete, update, or truncate historical sales, receipts, supplier transactions, stock movements, cash movements, cost allocations, or audit logs.
- Preserve the old organization and its backup; only archive-label it and move the sole ADMIN profile to a new organization.
- Do not invent customer relationships, contact numbers, opening inventory, sales, or purchases.
- Catalog prices are market references, not supplier quotes; record their source/date and exclude or disclose VAT status.
- Every new product has a material-appropriate base unit and positive market price; opening stock remains zero until physically counted.
- No schema change is expected; use an auditable data migration and deploy app compatibility changes.

## Review Focus

- Profile/org/branch transfer is atomic; verify one ADMIN profile resolves to the new organization and branch.
- Old financial and stock ledgers remain byte-for-byte unchanged; compare aggregate row counts before and after.
- Every product category, brand, unit, warehouse, supplier, payment method, and role belongs to the new organization; verify with SQL joins.
- Product material/unit/price tuples match the dated market source; verify via a catalog review query.
- Inventory, finance, and product create actions use the signed-in organization, not a hard-coded UUID; verify typecheck, unit checks, and browser actions are tenant-scoped.

---

### Task 1: Resolve tenant ID from the authenticated session

**Files:**
- Modify: `src/components/layout/shell-context.tsx`
- Modify: `src/app/inventory/page.tsx`
- Modify: `src/app/finance/page.tsx`
- Modify: `src/app/products/page.tsx`
- Test: `pnpm exec tsc --noEmit` and focused browser checks

- [x] Add `organizationId` to the shell snapshot/context and refresh it from the signed-in profile.
- [x] Replace the three hard-coded organization IDs; key product cache by organization and refresh affected screens when tenant changes.
- [x] Verify `rg ORG_ID src` returns no client hard-coded tenant constants and typecheck succeeds.

### Task 2: Prepare and apply the clean tenant catalog

**Files:**
- Create: `supabase/migrations/<generated>_replace_demo_workspace_with_real_catalog.sql`

- [x] Generate the migration filename through `supabase migration new` and align it with the applied remote version.
- [x] Create a new organization, primary branch, five warehouses, zero-balance cashboxes, payment methods, copied system roles, three verified suppliers, five material categories, and 13 real-material products.
- [x] Use source-backed Cairo market references: Ezz rebar at 42,082 EGP/ton; Beshay class reference at 38,500 EGP/ton; grey cement at 4,048 EGP/ton; Suez cement at 3,450-3,460 EGP/ton; Elsewedy cement at 3,650 EGP/ton; distributor premium 500-1,000 EGP/ton; standard red brick at 3,500 EGP/1,000; fine sand retail reference at 680 EGP/m3. Record source date (2026-12-11/12) and note retail prices are estimates where a premium was applied.
- [x] Insert product names with diameters/weights and base units: rebar = ton, cement = 50kg bag, aggregates = m3, bricks = thousand bricks.
- [x] Move the single ADMIN profile and branch to the new organization; mark the old organization as archive. Do not copy any transaction or stock rows.
- [x] Apply the migration and verify old ledgers unchanged, 13 catalog products, zero active stock rows, and app access through the new tenant.

### Task 3: Validate and deploy

- [x] Run unit tests, lint, typecheck, and production build.
- [x] Deploy the authenticated-tenant changes and seeded catalog.
- [x] Test products, inventory, sales, and settings in the production browser; confirm zero demo transaction/stock records in the active tenant.
- [x] Report that the archived old tenant retains demo history until the owner approves a separate financial-history deletion process.

## Verification Notes

- Production admin profile now belongs to organization `4e4f596a-50ba-4fe8-a804-523335d7a056` and branch `f2eb004e-e7fa-4d64-bd5c-7c632fdfba9d`.
- The active tenant contains 13 products, 5 warehouses, 3 suppliers, 2 cashboxes, 5 payment methods, 0 customers, 0 sales invoices, and 0 stock-movement rows.
- The archived tenant retains 1,507 sales invoices, 6,002 stock movements, 1,001 customers, and 700 suppliers.
- Browser verification showed realistic product names and units, 13 inventory cards, 0 inventory balance, 0 reservations, 0 sales invoices, and no “صنف تحميل” names.
