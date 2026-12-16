DROP POLICY IF EXISTS rbac_delete_customers ON public.customers;
CREATE POLICY rbac_delete_customers
ON public.customers
AS RESTRICTIVE
FOR DELETE
TO authenticated
USING (public.user_has_permission('admin_system_settings'));

DROP POLICY IF EXISTS rbac_delete_products ON public.products;
CREATE POLICY rbac_delete_products
ON public.products
AS RESTRICTIVE
FOR DELETE
TO authenticated
USING (public.user_has_permission('admin_system_settings'));
