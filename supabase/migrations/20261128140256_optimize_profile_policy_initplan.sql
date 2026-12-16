DROP POLICY IF EXISTS rls_profiles_self_branch_update ON public.profiles;
CREATE POLICY rls_profiles_self_branch_update ON public.profiles
	FOR UPDATE TO authenticated
	USING (
		id = (SELECT auth.uid())
		AND organization_id = (SELECT public.auth_org_id())
	)
	WITH CHECK (
		id = (SELECT auth.uid())
		AND organization_id = (SELECT public.auth_org_id())
	);
