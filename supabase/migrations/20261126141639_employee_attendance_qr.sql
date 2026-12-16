UPDATE public.roles
SET permissions_json = COALESCE(permissions_json, '{}'::jsonb) || '{"page_attendance_view":true}'::jsonb;

UPDATE public.profiles
SET permissions_json = COALESCE(permissions_json, '{}'::jsonb) || '{"page_attendance_view":true}'::jsonb;

CREATE TABLE public.attendance_qr_challenges (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE RESTRICT,
  branch_id UUID NOT NULL REFERENCES public.branches(id) ON DELETE RESTRICT,
  created_by UUID NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  token_hash TEXT NOT NULL UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL DEFAULT (now() + INTERVAL '60 seconds')
);

CREATE INDEX attendance_qr_challenges_expiry_idx
  ON public.attendance_qr_challenges (expires_at);

CREATE TABLE public.attendance_records (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE RESTRICT,
  branch_id UUID NOT NULL REFERENCES public.branches(id) ON DELETE RESTRICT,
  employee_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  challenge_id UUID NOT NULL REFERENCES public.attendance_qr_challenges(id) ON DELETE RESTRICT,
  event_type TEXT NOT NULL CHECK (event_type IN ('CHECK_IN', 'CHECK_OUT')),
  recorded_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  attendance_day DATE NOT NULL,
  CONSTRAINT attendance_records_once_per_challenge UNIQUE (employee_id, challenge_id),
  CONSTRAINT attendance_records_once_per_event_per_day UNIQUE (employee_id, attendance_day, event_type)
);

CREATE INDEX attendance_records_org_day_idx
  ON public.attendance_records (organization_id, attendance_day, branch_id);
CREATE INDEX attendance_records_employee_day_idx
  ON public.attendance_records (employee_id, attendance_day DESC);

CREATE OR REPLACE FUNCTION public.set_attendance_day()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  organization_timezone TEXT;
BEGIN
  SELECT timezone INTO organization_timezone
  FROM public.organizations
  WHERE id = NEW.organization_id;

  IF organization_timezone IS NULL THEN
    RAISE EXCEPTION 'Attendance organization does not exist';
  END IF;

  NEW.recorded_at := now();
  NEW.attendance_day := (NEW.recorded_at AT TIME ZONE organization_timezone)::DATE;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.set_attendance_day() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER attendance_records_set_server_time
  BEFORE INSERT ON public.attendance_records
  FOR EACH ROW EXECUTE FUNCTION public.set_attendance_day();

ALTER TABLE public.attendance_qr_challenges ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.attendance_records ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.attendance_qr_challenges FROM anon, authenticated;
GRANT ALL ON public.attendance_qr_challenges TO service_role;

REVOKE ALL ON public.attendance_records FROM anon, authenticated;
GRANT SELECT ON public.attendance_records TO authenticated;
GRANT ALL ON public.attendance_records TO service_role;

CREATE POLICY attendance_records_read_own
  ON public.attendance_records
  FOR SELECT TO authenticated
  USING (employee_id = (SELECT auth.uid()));