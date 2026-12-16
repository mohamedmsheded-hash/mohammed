CREATE OR REPLACE FUNCTION public.prevent_financial_hard_delete()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_TABLE_NAME IN ('sales_invoice_lines', 'cost_allocations')
     AND current_setting('app.invoice_edit', true) = 'on'
     AND EXISTS (
       SELECT 1 FROM public.profiles
       WHERE id = auth.uid() AND role_code = 'ADMIN' AND is_active = true
     ) THEN
    RETURN OLD;
  END IF;

  RAISE EXCEPTION 'Hard delete is disabled for financial record % (%)', TG_TABLE_NAME, OLD.id
    USING ERRCODE = '55000';
END;
$$;

CREATE OR REPLACE FUNCTION public.prevent_sales_invoice_fact_update()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF current_setting('app.invoice_edit', true) = 'on'
     AND EXISTS (
       SELECT 1 FROM public.profiles
       WHERE id = auth.uid() AND role_code = 'ADMIN' AND is_active = true
     ) THEN
    RETURN NEW;
  END IF;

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

ALTER FUNCTION public.rpc_edit_sales_invoice(
  UUID, UUID, TEXT, UUID, UUID, UUID, DATE, public.payment_type_enum,
  NUMERIC, NUMERIC, NUMERIC, TEXT, JSONB
) RENAME TO rpc_edit_sales_invoice_core;

REVOKE ALL ON FUNCTION public.rpc_edit_sales_invoice_core(
  UUID, UUID, TEXT, UUID, UUID, UUID, DATE, public.payment_type_enum,
  NUMERIC, NUMERIC, NUMERIC, TEXT, JSONB
) FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.rpc_edit_sales_invoice(
  p_invoice_id UUID,
  p_edited_by UUID,
  p_edit_reason TEXT,
  p_customer_id UUID,
  p_sub_customer_id UUID,
  p_warehouse_id UUID,
  p_invoice_date DATE,
  p_payment_type public.payment_type_enum,
  p_discount_amount NUMERIC(15,2),
  p_freight_charge NUMERIC(15,2),
  p_paid_amount NUMERIC(15,2),
  p_notes TEXT,
  p_lines JSONB
) RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_organization_id UUID;
  v_result JSONB;
BEGIN
  IF auth.uid() IS NULL OR auth.uid() <> p_edited_by OR NOT EXISTS (
    SELECT 1 FROM public.profiles
    WHERE id = auth.uid() AND role_code = 'ADMIN' AND is_active = true
  ) THEN
    RAISE EXCEPTION 'تعديل الفواتير متاح لحساب المدير العام النشط فقط'
      USING ERRCODE = '42501';
  END IF;

  SELECT organization_id INTO v_organization_id
  FROM public.sales_invoices
  WHERE id = p_invoice_id
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'الفاتورة غير موجودة'; END IF;

  IF NOT EXISTS (
       SELECT 1 FROM public.warehouses
       WHERE id = p_warehouse_id AND organization_id = v_organization_id AND is_active = true
     )
     OR (p_customer_id IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM public.customers
       WHERE id = p_customer_id AND organization_id = v_organization_id AND is_active = true
     ))
     OR (p_sub_customer_id IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM public.customers
       WHERE id = p_sub_customer_id AND organization_id = v_organization_id
         AND parent_customer_id = p_customer_id AND is_active = true
     )) THEN
    RAISE EXCEPTION 'بيانات العميل أو المخزن لا تتبع المؤسسة الحالية';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM jsonb_array_elements(p_lines) AS item
    WHERE NOT EXISTS (
      SELECT 1 FROM public.products
      WHERE id = (item->>'product_id')::UUID AND organization_id = v_organization_id
    ) OR NOT EXISTS (
      SELECT 1 FROM public.units WHERE id = (item->>'entered_unit_id')::UUID
    )
  ) THEN
    RAISE EXCEPTION 'أحد الأصناف أو وحدات القياس غير صالح للمؤسسة الحالية';
  END IF;

  PERFORM set_config('app.invoice_edit', 'on', true);

  v_result := public.rpc_edit_sales_invoice_core(
    p_invoice_id, p_edited_by, p_edit_reason, p_customer_id, p_sub_customer_id,
    p_warehouse_id, p_invoice_date, p_payment_type, p_discount_amount,
    p_freight_charge, p_paid_amount, p_notes, p_lines
  );

  UPDATE public.sales_invoices invoice
  SET customer_name_snap = customer.name_ar,
      customer_phone_snap = customer.phone,
      customer_tax_id_snap = customer.tax_id,
      customer_address_snap = customer.address,
      sub_customer_name_snap = sub_customer.name_ar,
      warehouse_name_snap = warehouse.name_ar
  FROM public.warehouses warehouse
  LEFT JOIN public.customers customer ON customer.id = p_customer_id
  LEFT JOIN public.customers sub_customer ON sub_customer.id = p_sub_customer_id
  WHERE invoice.id = p_invoice_id
    AND warehouse.id = p_warehouse_id;

  RETURN v_result;
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_edit_sales_invoice(
  UUID, UUID, TEXT, UUID, UUID, UUID, DATE, public.payment_type_enum,
  NUMERIC, NUMERIC, NUMERIC, TEXT, JSONB
) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_edit_sales_invoice(
  UUID, UUID, TEXT, UUID, UUID, UUID, DATE, public.payment_type_enum,
  NUMERIC, NUMERIC, NUMERIC, TEXT, JSONB
) TO authenticated;