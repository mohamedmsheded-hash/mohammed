CREATE INDEX IF NOT EXISTS idx_sales_returns_reversed_by
	ON public.sales_returns (reversed_by)
	WHERE reversed_by IS NOT NULL;
