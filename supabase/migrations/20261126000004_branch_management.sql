-- Branch administration and per-user branch switching.
-- Keep branch history intact by deactivating branches instead of deleting them.

DROP POLICY IF EXISTS rls_branches_manage ON public.branches;
CREATE POLICY rls_branches_manage ON public.branches
FOR ALL TO authenticated
USING (organization_id = auth_org_id())
WITH CHECK (organization_id = auth_org_id());

DROP POLICY IF EXISTS rls_profiles_self_branch_update ON public.profiles;
CREATE POLICY rls_profiles_self_branch_update ON public.profiles
FOR UPDATE TO authenticated
USING (id = auth.uid() AND organization_id = auth_org_id())
WITH CHECK (id = auth.uid() AND organization_id = auth_org_id());
