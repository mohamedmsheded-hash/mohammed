DROP POLICY IF EXISTS rbac_select_sales_invoice_lines ON public.sales_invoice_lines;

CREATE POLICY rbac_select_sales_invoice_lines
ON public.sales_invoice_lines
FOR SELECT
TO authenticated
USING (
  user_has_any_permission(ARRAY[
    'page_sales_view',
    'page_reports_view',
    'sales_create',
    'sales_approve',
    'sales_edit',
    'sales_cancel',
    'reports_view_profit'
  ])
);
