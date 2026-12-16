ALTER TABLE public.roles
  ADD COLUMN IF NOT EXISTS permissions_json JSONB NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS permission_overrides_json JSONB;

UPDATE public.profiles
SET permission_overrides_json = permissions_json
WHERE permission_overrides_json IS NULL
  AND permissions_json <> '{}'::jsonb;

INSERT INTO public.roles (organization_id, code, name_ar, description, is_system, permissions_json)
SELECT
  org.id,
  role.code,
  role.name_ar,
  role.description,
  true,
  role.permissions_json
FROM public.organizations org
CROSS JOIN (
  VALUES
    (
      'ACCOUNTANT', 'مدير الحسابات والمالية', 'صلاحيات الإدارة المالية والمبيعات والتقارير',
      '{"page_dashboard_view":true,"page_sales_view":true,"page_purchases_view":true,"page_quotes_view":true,"page_returns_view":true,"page_products_view":true,"page_inventory_view":true,"page_customers_view":true,"page_suppliers_view":true,"page_finance_view":true,"page_expenses_view":true,"page_reports_view":true,"page_excel_view":true,"page_archive_view":true,"sales_create":true,"sales_approve":true,"sales_edit":true,"sales_discount":true,"sales_cancel":true,"purchases_create":true,"purchases_weighbridge":true,"purchases_landed_cost":true,"inventory_transfer":true,"inventory_adjust":true,"finance_receipt":true,"finance_payment":true,"finance_close_shift":true,"finance_view_ledger":true,"pricing_edit":true,"pricing_add_product":true,"reports_view_profit":true,"reports_view_debts":true,"reports_export_excel":true}'::jsonb
    ),
    (
      'WAREHOUSE_KEEPER', 'أمين مخزن', 'صلاحيات الاستلام والصرف والتحويل والجرد',
      '{"page_dashboard_view":true,"page_purchases_view":true,"page_delivery_view":true,"page_returns_view":true,"page_products_view":true,"page_inventory_view":true,"purchases_create":true,"purchases_weighbridge":true,"inventory_dispatch":true,"inventory_transfer":true,"inventory_adjust":true,"inventory_scrap_access":true}'::jsonb
    ),
    (
      'CASHIER', 'كاشير ومسؤول مبيعات', 'صلاحيات المبيعات والقبض',
      '{"page_dashboard_view":true,"page_sales_view":true,"page_quotes_view":true,"page_customers_view":true,"page_finance_view":true,"sales_create":true,"sales_approve":true,"sales_discount":true,"finance_receipt":true,"finance_close_shift":true}'::jsonb
    ),
    (
      'STAFF', 'موظف عام', 'صلاحيات أساسية قابلة للتخصيص',
      '{"page_dashboard_view":true,"page_sales_view":true,"sales_create":true}'::jsonb
    )
) AS role(code, name_ar, description, permissions_json)
ON CONFLICT (organization_id, code) DO UPDATE
SET name_ar = EXCLUDED.name_ar,
    description = EXCLUDED.description,
    is_system = true,
    permissions_json = EXCLUDED.permissions_json;

UPDATE public.profiles profile
SET permissions_json = role.permissions_json
FROM public.roles role
WHERE role.organization_id = profile.organization_id
  AND role.code = profile.role_code
  AND profile.permissions_json = '{}'::jsonb;

CREATE OR REPLACE FUNCTION public.user_has_permission(p_permission_code VARCHAR)
RETURNS BOOLEAN
LANGUAGE SQL
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE((
    SELECT profile.role_code = 'ADMIN'
      OR profile.permissions_json -> p_permission_code = 'true'::jsonb
    FROM public.profiles profile
    WHERE profile.id = auth.uid()
      AND profile.is_active = true
  ), false);
$$;

DROP POLICY IF EXISTS rls_profiles_restrict_select ON public.profiles;
CREATE POLICY rls_profiles_restrict_select ON public.profiles
  AS RESTRICTIVE FOR SELECT TO authenticated
  USING (id = auth.uid() OR public.user_has_permission('admin_manage_users'));

DROP POLICY IF EXISTS rls_profiles_restrict_update ON public.profiles;
CREATE POLICY rls_profiles_restrict_update ON public.profiles
  AS RESTRICTIVE FOR UPDATE TO authenticated
  USING (id = auth.uid() OR public.user_has_permission('admin_manage_users'))
  WITH CHECK (id = auth.uid() OR public.user_has_permission('admin_manage_users'));

REVOKE UPDATE ON public.profiles FROM authenticated;
GRANT UPDATE (branch_id) ON public.profiles TO authenticated;

DROP POLICY IF EXISTS rls_user_warehouse_access_restrict ON public.user_warehouse_access;
CREATE POLICY rls_user_warehouse_access_restrict ON public.user_warehouse_access
  AS RESTRICTIVE FOR SELECT TO authenticated
  USING (user_id = auth.uid() OR public.user_has_permission('admin_manage_users'));

REVOKE INSERT, UPDATE, DELETE ON public.user_warehouse_access FROM authenticated;