-- Allow authenticated ERP users to read sales returns for their organization.
-- Writes remain restricted to existing SECURITY DEFINER RPC wrappers.

ALTER TABLE public.sales_returns ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sales_return_lines ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS sales_returns_org_read ON public.sales_returns;
CREATE POLICY sales_returns_org_read ON public.sales_returns
  FOR SELECT TO authenticated
  USING (
    organization_id = (SELECT public.auth_org_id())
    AND (
      (SELECT public.user_has_permission('page_returns_view'))
      OR (SELECT public.user_has_permission('page_sales_view'))
      OR (SELECT public.user_has_permission('sales_cancel'))
      OR (SELECT public.user_has_permission('admin_system_settings'))
    )
  );

DROP POLICY IF EXISTS sales_return_lines_org_read ON public.sales_return_lines;
CREATE POLICY sales_return_lines_org_read ON public.sales_return_lines
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.sales_returns sales_return
      WHERE sales_return.id = sales_return_id
        AND sales_return.organization_id = (SELECT public.auth_org_id())
    )
    AND (
      (SELECT public.user_has_permission('page_returns_view'))
      OR (SELECT public.user_has_permission('page_sales_view'))
      OR (SELECT public.user_has_permission('sales_cancel'))
      OR (SELECT public.user_has_permission('admin_system_settings'))
    )
  );
