ALTER TABLE public.products
	ADD COLUMN IF NOT EXISTS vat_exempt BOOLEAN NOT NULL DEFAULT false,
	ADD COLUMN IF NOT EXISTS vat_rate_override NUMERIC(5,2);

DO $$
BEGIN
	IF NOT EXISTS (
		SELECT 1 FROM pg_constraint
		WHERE conname = 'products_vat_rate_override_range'
			AND conrelid = 'public.products'::regclass
	) THEN
		ALTER TABLE public.products
			ADD CONSTRAINT products_vat_rate_override_range
			CHECK (vat_rate_override IS NULL OR vat_rate_override BETWEEN 0 AND 100) NOT VALID;
	END IF;
END;
$$;

ALTER TABLE public.products
	VALIDATE CONSTRAINT products_vat_rate_override_range;

ALTER TABLE public.sales_invoice_lines
	ADD COLUMN IF NOT EXISTS vat_rate_snap NUMERIC(5,2) NOT NULL DEFAULT 14.00,
	ADD COLUMN IF NOT EXISTS vat_amount NUMERIC(15,2) NOT NULL DEFAULT 0.00;

DO $$
BEGIN
	IF NOT EXISTS (
		SELECT 1 FROM pg_constraint
		WHERE conname = 'sales_invoice_lines_vat_rate_range'
			AND conrelid = 'public.sales_invoice_lines'::regclass
	) THEN
		ALTER TABLE public.sales_invoice_lines
			ADD CONSTRAINT sales_invoice_lines_vat_rate_range
			CHECK (vat_rate_snap BETWEEN 0 AND 100) NOT VALID;
	END IF;

	IF NOT EXISTS (
		SELECT 1 FROM pg_constraint
		WHERE conname = 'sales_invoice_lines_vat_amount_nonnegative'
			AND conrelid = 'public.sales_invoice_lines'::regclass
	) THEN
		ALTER TABLE public.sales_invoice_lines
			ADD CONSTRAINT sales_invoice_lines_vat_amount_nonnegative
			CHECK (vat_amount >= 0) NOT VALID;
	END IF;
END;
$$;

ALTER TABLE public.sales_invoice_lines
	VALIDATE CONSTRAINT sales_invoice_lines_vat_rate_range;
ALTER TABLE public.sales_invoice_lines
	VALIDATE CONSTRAINT sales_invoice_lines_vat_amount_nonnegative;

