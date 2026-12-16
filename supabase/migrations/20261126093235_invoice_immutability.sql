-- Preserve invoice facts and financial records after creation.

ALTER TABLE public.sales_invoices
  ADD COLUMN IF NOT EXISTS organization_name_snap VARCHAR(150),
  ADD COLUMN IF NOT EXISTS organization_tax_number_snap VARCHAR(50),
  ADD COLUMN IF NOT EXISTS organization_commercial_reg_snap VARCHAR(50),
  ADD COLUMN IF NOT EXISTS organization_settings_snap JSONB,
  ADD COLUMN IF NOT EXISTS customer_name_snap VARCHAR(150),
  ADD COLUMN IF NOT EXISTS customer_phone_snap VARCHAR(25),
  ADD COLUMN IF NOT EXISTS customer_tax_id_snap VARCHAR(50),
  ADD COLUMN IF NOT EXISTS customer_address_snap TEXT,
  ADD COLUMN IF NOT EXISTS sub_customer_name_snap VARCHAR(150),
  ADD COLUMN IF NOT EXISTS warehouse_name_snap VARCHAR(100);

ALTER TABLE public.sales_invoice_lines
  ADD COLUMN IF NOT EXISTS unit_name_snap VARCHAR(50);

UPDATE public.sales_invoices AS invoice
SET customer_name_snap = COALESCE(invoice.customer_name_snap, customer.name_ar),
    customer_phone_snap = COALESCE(invoice.customer_phone_snap, customer.phone),
    customer_tax_id_snap = COALESCE(invoice.customer_tax_id_snap, customer.tax_id),
    customer_address_snap = COALESCE(invoice.customer_address_snap, customer.address)
FROM public.customers AS customer
WHERE invoice.customer_id = customer.id;

UPDATE public.sales_invoices AS invoice
SET sub_customer_name_snap = COALESCE(invoice.sub_customer_name_snap, customer.name_ar)
FROM public.customers AS customer
WHERE invoice.sub_customer_id = customer.id;

UPDATE public.sales_invoices AS invoice
SET warehouse_name_snap = COALESCE(invoice.warehouse_name_snap, warehouse.name_ar)
FROM public.warehouses AS warehouse
WHERE invoice.warehouse_id = warehouse.id;

UPDATE public.sales_invoices AS invoice
SET organization_name_snap = COALESCE(invoice.organization_name_snap, organization.name_ar),
    organization_tax_number_snap = COALESCE(invoice.organization_tax_number_snap, organization.tax_number),
    organization_commercial_reg_snap = COALESCE(invoice.organization_commercial_reg_snap, organization.commercial_reg),
    organization_settings_snap = COALESCE(invoice.organization_settings_snap, organization.settings)
FROM public.organizations AS organization
WHERE invoice.organization_id = organization.id;

UPDATE public.sales_invoice_lines AS line
SET unit_name_snap = COALESCE(line.unit_name_snap, unit.name_ar)
FROM public.units AS unit
WHERE line.entered_unit_id = unit.id;

CREATE OR REPLACE FUNCTION public.prevent_financial_hard_delete()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'Hard delete is disabled for financial record % (%)', TG_TABLE_NAME, OLD.id
    USING ERRCODE = '55000';
END;
$$;

DO $$
DECLARE
  table_name TEXT;
  protected_tables TEXT[] := ARRAY[
    'sales_invoices', 'sales_invoice_lines', 'sales_returns', 'sales_return_lines',
    'goods_receipts', 'goods_receipt_lines', 'purchase_orders', 'purchase_order_lines',
    'receipts', 'receipt_allocations', 'receipt_payment_splits', 'payments', 'expenses',
    'supplier_transactions', 'supplier_transaction_lines', 'stock_movements',
    'cash_movements', 'cost_allocations', 'audit_logs'
  ];
BEGIN
  FOREACH table_name IN ARRAY protected_tables LOOP
    IF to_regclass(format('public.%I', table_name)) IS NOT NULL THEN
      EXECUTE format('DROP TRIGGER IF EXISTS prevent_financial_hard_delete ON public.%I', table_name);
      EXECUTE format(
        'CREATE TRIGGER prevent_financial_hard_delete BEFORE DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.prevent_financial_hard_delete()',
        table_name
      );
    END IF;
  END LOOP;
END;
$$;

CREATE OR REPLACE FUNCTION public.prevent_financial_truncate()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'TRUNCATE is disabled for protected financial table %', TG_TABLE_NAME
    USING ERRCODE = '55000';
END;
$$;

DO $$
DECLARE
  table_name TEXT;
  protected_tables TEXT[] := ARRAY[
    'sales_invoices', 'sales_invoice_lines', 'sales_returns', 'sales_return_lines',
    'goods_receipts', 'goods_receipt_lines', 'purchase_orders', 'purchase_order_lines',
    'receipts', 'receipt_allocations', 'receipt_payment_splits', 'payments', 'expenses',
    'supplier_transactions', 'supplier_transaction_lines', 'stock_movements',
    'cash_movements', 'cost_allocations', 'audit_logs'
  ];
BEGIN
  FOREACH table_name IN ARRAY protected_tables LOOP
    IF to_regclass(format('public.%I', table_name)) IS NOT NULL THEN
      EXECUTE format('DROP TRIGGER IF EXISTS prevent_financial_truncate ON public.%I', table_name);
      EXECUTE format(
        'CREATE TRIGGER prevent_financial_truncate BEFORE TRUNCATE ON public.%I FOR EACH STATEMENT EXECUTE FUNCTION public.prevent_financial_truncate()',
        table_name
      );
    END IF;
  END LOOP;
END;
$$;

CREATE OR REPLACE FUNCTION public.prevent_financial_ledger_update()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'Updates are disabled for append-only ledger % (%)', TG_TABLE_NAME, OLD.id
    USING ERRCODE = '55000';
END;
$$;

DO $$
DECLARE
  table_name TEXT;
  ledger_tables TEXT[] := ARRAY['stock_movements', 'cash_movements', 'cost_allocations', 'audit_logs'];
BEGIN
  FOREACH table_name IN ARRAY ledger_tables LOOP
    IF to_regclass(format('public.%I', table_name)) IS NOT NULL THEN
      EXECUTE format('DROP TRIGGER IF EXISTS prevent_financial_ledger_update ON public.%I', table_name);
      EXECUTE format(
        'CREATE TRIGGER prevent_financial_ledger_update BEFORE UPDATE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.prevent_financial_ledger_update()',
        table_name
      );
    END IF;
  END LOOP;
END;
$$;

CREATE OR REPLACE FUNCTION public.prevent_sales_invoice_fact_update()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF (to_jsonb(NEW) - ARRAY[
        'status', 'paid_amount', 'approved_by', 'approved_at', 'updated_at',
        'last_edited_by', 'last_edited_at', 'edit_reason', 'cancel_reason',
        'cancelled_by', 'cancelled_at'
      ]::TEXT[])
     IS DISTINCT FROM
     (to_jsonb(OLD) - ARRAY[
        'status', 'paid_amount', 'approved_by', 'approved_at', 'updated_at',
        'last_edited_by', 'last_edited_at', 'edit_reason', 'cancel_reason',
        'cancelled_by', 'cancelled_at'
      ]::TEXT[]) THEN
    RAISE EXCEPTION 'Invoice facts are immutable; cancel the invoice and create a replacement instead'
      USING ERRCODE = '55000';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS sales_invoice_facts_immutable ON public.sales_invoices;
CREATE TRIGGER sales_invoice_facts_immutable
BEFORE UPDATE ON public.sales_invoices
FOR EACH ROW EXECUTE FUNCTION public.prevent_sales_invoice_fact_update();

CREATE OR REPLACE FUNCTION public.prevent_sales_invoice_line_fact_update()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF (to_jsonb(NEW) - ARRAY['historical_cogs', 'historical_profit', 'is_superseded']::TEXT[])
     IS DISTINCT FROM
     (to_jsonb(OLD) - ARRAY['historical_cogs', 'historical_profit', 'is_superseded']::TEXT[]) THEN
    RAISE EXCEPTION 'Invoice line facts are immutable; cancel the invoice and create a replacement instead'
      USING ERRCODE = '55000';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS sales_invoice_line_facts_immutable ON public.sales_invoice_lines;
CREATE TRIGGER sales_invoice_line_facts_immutable
BEFORE UPDATE ON public.sales_invoice_lines
FOR EACH ROW EXECUTE FUNCTION public.prevent_sales_invoice_line_fact_update();

DROP POLICY IF EXISTS rls_sales_invoices_no_delete_approved ON public.sales_invoices;
DROP POLICY IF EXISTS rls_sales_invoices_no_delete ON public.sales_invoices;
CREATE POLICY rls_sales_invoices_no_delete
  ON public.sales_invoices FOR DELETE TO authenticated USING (false);

REVOKE ALL ON FUNCTION public.rpc_edit_sales_invoice(
  UUID, UUID, TEXT, UUID, UUID, UUID, DATE, payment_type_enum,
  NUMERIC, NUMERIC, NUMERIC, TEXT, JSONB
) FROM PUBLIC, authenticated;

COMMENT ON COLUMN public.sales_invoices.customer_name_snap IS 'Customer name captured when the invoice was created.';
COMMENT ON COLUMN public.sales_invoices.warehouse_name_snap IS 'Warehouse name captured when the invoice was created.';
COMMENT ON COLUMN public.sales_invoices.organization_settings_snap IS 'Invoice-facing organization settings captured when the invoice was created.';
COMMENT ON COLUMN public.sales_invoice_lines.unit_name_snap IS 'Unit name captured when the invoice line was created.';