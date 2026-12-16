CREATE INDEX IF NOT EXISTS idx_sales_returns_cashbox_id
  ON public.sales_returns (cashbox_id);
