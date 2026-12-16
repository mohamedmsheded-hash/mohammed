-- Round 9 confirmed data cleanup.
-- Deletes only the approved test candidates and dependent rows.

CREATE TEMP TABLE round9_return_ids ON COMMIT DROP AS
SELECT id FROM public.sales_returns
WHERE (return_number >= 'RET-2026-00001' AND return_number <= 'RET-2026-00009')
   OR (return_number = 'RET-2026-00009' AND original_invoice_id IN (
       SELECT id FROM public.sales_invoices WHERE invoice_number = 'INV-2026-00003'
   ))
;

CREATE TEMP TABLE round9_return_lines ON COMMIT DROP AS
SELECT rl.*
FROM public.sales_return_lines rl
JOIN round9_return_ids r ON r.id = rl.sales_return_id;

DELETE FROM public.inventory_cost_layers il
WHERE EXISTS (
    SELECT 1
    FROM round9_return_lines rl
    WHERE il.organization_id = (SELECT organization_id FROM public.sales_returns sr WHERE sr.id = rl.sales_return_id)
      AND il.warehouse_id = rl.target_warehouse_id
      AND il.product_id = rl.product_id
      AND il.initial_qty = rl.returned_quantity
      AND il.remaining_qty = rl.returned_quantity
      AND il.purchase_unit_price = rl.historical_unit_cost
);

DELETE FROM public.sales_return_lines
WHERE sales_return_id IN (SELECT id FROM round9_return_ids);

DELETE FROM public.sales_returns
WHERE id IN (SELECT id FROM round9_return_ids);

-- Remove the approved draft invoice and dependent draft lines if present.
CREATE TEMP TABLE round9_draft_invoice_ids ON COMMIT DROP AS
SELECT id FROM public.sales_invoices
WHERE invoice_number = 'INV-2026-00011' AND status = 'DRAFT';

CREATE TEMP TABLE round9_draft_invoice_lines ON COMMIT DROP AS
SELECT id FROM public.sales_invoice_lines
WHERE sales_invoice_id IN (SELECT id FROM round9_draft_invoice_ids);

DELETE FROM public.cost_allocations
WHERE sales_invoice_line_id IN (SELECT id FROM round9_draft_invoice_lines);

DELETE FROM public.receipts
WHERE source_doc_type = 'SALES_INVOICE'
  AND source_doc_id IN (SELECT id FROM round9_draft_invoice_ids);

DELETE FROM public.sales_invoice_lines
WHERE sales_invoice_id IN (SELECT id FROM round9_draft_invoice_ids);

DELETE FROM public.sales_invoices
WHERE id IN (SELECT id FROM round9_draft_invoice_ids);

-- Remove approved QA profiles and auth users.
CREATE TEMP TABLE round9_profile_ids ON COMMIT DROP AS
SELECT id FROM public.profiles
WHERE full_name IN ('Round 5 Cashier', 'Round 5 Admin', 'QA Audit Cashier', 'موظف اختبار آلي');

DELETE FROM public.profiles
WHERE id IN (SELECT id FROM round9_profile_ids);

CREATE TEMP TABLE round9_role_ids ON COMMIT DROP AS
SELECT id FROM public.roles
WHERE name_ar = 'QA كاشير مرتجعات';

DELETE FROM public.roles
WHERE id IN (SELECT id FROM round9_role_ids);

DELETE FROM auth.users
WHERE id IN (SELECT id FROM round9_profile_ids)
   OR (raw_user_meta_data ->> 'full_name') IN ('Round 5 Cashier', 'Round 5 Admin', 'QA Audit Cashier', 'موظف اختبار آلي');
