CREATE POLICY attendance_qr_challenges_deny_clients
  ON public.attendance_qr_challenges
  FOR ALL TO anon, authenticated
  USING (false)
  WITH CHECK (false);