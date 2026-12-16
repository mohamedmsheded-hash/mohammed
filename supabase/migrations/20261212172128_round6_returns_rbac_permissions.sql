-- Return operations have their own permission; invoice cancellation must not grant them.
DROP POLICY IF EXISTS rbac_select_sales_returns ON public.sales_returns;
CREATE POLICY rbac_select_sales_returns ON public.sales_returns
	AS RESTRICTIVE FOR SELECT TO authenticated
	USING (public.user_has_any_permission(ARRAY[
		'page_returns_view', 'page_sales_view', 'sales_return_approve', 'admin_system_settings'
	]::text[]));

DROP POLICY IF EXISTS rbac_insert_sales_returns ON public.sales_returns;
CREATE POLICY rbac_insert_sales_returns ON public.sales_returns
	AS RESTRICTIVE FOR INSERT TO authenticated
	WITH CHECK (public.user_has_any_permission(ARRAY['sales_return_approve']::text[]));

DROP POLICY IF EXISTS rbac_update_sales_returns ON public.sales_returns;
CREATE POLICY rbac_update_sales_returns ON public.sales_returns
	AS RESTRICTIVE FOR UPDATE TO authenticated
	USING (public.user_has_any_permission(ARRAY['sales_return_approve']::text[]))
	WITH CHECK (public.user_has_any_permission(ARRAY['sales_return_approve']::text[]));

DROP POLICY IF EXISTS sales_returns_org_read ON public.sales_returns;
CREATE POLICY sales_returns_org_read ON public.sales_returns
	FOR SELECT TO authenticated
	USING (
		organization_id = (SELECT public.auth_org_id())
		AND public.user_has_any_permission(ARRAY[
			'page_returns_view', 'page_sales_view', 'sales_return_approve', 'admin_system_settings'
		]::text[])
	);

DROP POLICY IF EXISTS rbac_select_sales_return_lines ON public.sales_return_lines;
CREATE POLICY rbac_select_sales_return_lines ON public.sales_return_lines
	AS RESTRICTIVE FOR SELECT TO authenticated
	USING (public.user_has_any_permission(ARRAY[
		'page_returns_view', 'page_sales_view', 'sales_return_approve', 'admin_system_settings'
	]::text[]));

DROP POLICY IF EXISTS rbac_insert_sales_return_lines ON public.sales_return_lines;
CREATE POLICY rbac_insert_sales_return_lines ON public.sales_return_lines
	AS RESTRICTIVE FOR INSERT TO authenticated
	WITH CHECK (public.user_has_any_permission(ARRAY['sales_return_approve']::text[]));

DROP POLICY IF EXISTS rbac_update_sales_return_lines ON public.sales_return_lines;
CREATE POLICY rbac_update_sales_return_lines ON public.sales_return_lines
	AS RESTRICTIVE FOR UPDATE TO authenticated
	USING (public.user_has_any_permission(ARRAY['sales_return_approve']::text[]))
	WITH CHECK (public.user_has_any_permission(ARRAY['sales_return_approve']::text[]));

DROP POLICY IF EXISTS sales_return_lines_org_read ON public.sales_return_lines;
CREATE POLICY sales_return_lines_org_read ON public.sales_return_lines
	FOR SELECT TO authenticated
	USING (
		EXISTS (
			SELECT 1
			FROM public.sales_returns AS sales_return
			WHERE sales_return.id = sales_return_lines.sales_return_id
				AND sales_return.organization_id = (SELECT public.auth_org_id())
		)
		AND public.user_has_any_permission(ARRAY[
			'page_returns_view', 'page_sales_view', 'sales_return_approve', 'admin_system_settings'
		]::text[])
	);
