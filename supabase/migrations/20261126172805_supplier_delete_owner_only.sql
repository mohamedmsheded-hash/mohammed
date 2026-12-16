ALTER POLICY rbac_delete_suppliers
ON public.suppliers
USING (
  EXISTS (
    SELECT 1
    FROM public.profiles AS profile
    WHERE profile.id = (SELECT auth.uid())
      AND profile.organization_id = suppliers.organization_id
      AND profile.role_code = 'ADMIN'
      AND profile.is_active = true
  )
);