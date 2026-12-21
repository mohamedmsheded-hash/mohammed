-- Tighten warehouses SELECT policy so warehouse-scoped employees only see their assigned warehouses.
DROP POLICY IF EXISTS rls_warehouses_all ON public.warehouses;
DROP POLICY IF EXISTS rbac_select_warehouses ON public.warehouses;

CREATE POLICY rbac_select_warehouses
  ON public.warehouses
  FOR SELECT
  TO authenticated
  USING (
    organization_id = auth_org_id()
    AND user_can_access_warehouse(id, 'VIEW'::character varying)
  );

CREATE POLICY rls_warehouses_admin_write
  ON public.warehouses
  FOR ALL
  TO authenticated
  USING (
    organization_id = auth_org_id()
    AND user_has_any_permission(ARRAY['admin_system_settings'::text])
  )
  WITH CHECK (
    organization_id = auth_org_id()
    AND user_has_any_permission(ARRAY['admin_system_settings'::text])
  );
