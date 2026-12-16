ALTER TABLE public.sales_invoice_lines
  ADD COLUMN IF NOT EXISTS is_superseded BOOLEAN NOT NULL DEFAULT FALSE;

COMMENT ON COLUMN public.sales_invoice_lines.is_superseded IS
  'Marks an invoice line as superseded for reporting while preserving its historical record.';