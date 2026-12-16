CREATE UNIQUE INDEX IF NOT EXISTS uq_cash_sessions_one_open_per_cashbox
  ON public.cash_sessions (cashbox_id)
  WHERE closed_at IS NULL;
