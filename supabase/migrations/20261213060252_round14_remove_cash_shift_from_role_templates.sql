UPDATE public.roles
SET permissions_json = COALESCE(permissions_json, '{}'::jsonb) - 'finance_close_shift'
WHERE permissions_json ? 'finance_close_shift';

UPDATE public.roles
SET description = 'صلاحيات المبيعات والقبض',
    permissions_json = COALESCE(permissions_json, '{}'::jsonb) - 'finance_close_shift'
WHERE code = 'CASHIER';

UPDATE public.profiles
SET permissions_json = COALESCE(permissions_json, '{}'::jsonb) - 'finance_close_shift',
    permission_overrides_json = COALESCE(permission_overrides_json, '{}'::jsonb) - 'finance_close_shift'
WHERE permissions_json ? 'finance_close_shift'
   OR permission_overrides_json ? 'finance_close_shift';

UPDATE public.organizations
SET settings = COALESCE(settings, '{}'::jsonb) - 'shift_mode'
WHERE settings ? 'shift_mode';

DELETE FROM public.role_permissions rp
USING public.permissions p
WHERE rp.permission_id = p.id
  AND p.code = 'finance_close_shift';

DELETE FROM public.permissions
WHERE code = 'finance_close_shift';
