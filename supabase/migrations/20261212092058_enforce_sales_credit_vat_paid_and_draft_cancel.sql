-- Enforce sales credit, VAT, paid caps, and auditable draft cancellation.

ALTER TABLE public.sales_invoices
  ADD COLUMN IF NOT EXISTS vat_rate NUMERIC(5,2) NOT NULL DEFAULT 14.00,
  ADD COLUMN IF NOT EXISTS cancelled_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS cancelled_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS cancellation_reason TEXT;

CREATE OR REPLACE FUNCTION public.rpc_cancel_sales_invoice(
  p_invoice_id UUID,
  p_cancelled_by UUID,
  p_reason TEXT,
  p_refund_cash BOOLEAN DEFAULT false
) RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_inv RECORD;
  v_profile_org_id UUID;
  v_role_code TEXT;
  v_permissions JSONB;
  v_paid NUMERIC(15,2);
BEGIN
  IF auth.uid() IS NULL OR p_cancelled_by IS DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION 'يجب تسجيل الدخول بحساب الموظف المعتمد';
  END IF;

  SELECT organization_id, role_code, permissions_json
  INTO v_profile_org_id, v_role_code, v_permissions
  FROM public.profiles
  WHERE id = auth.uid() AND is_active = true;

  IF v_profile_org_id IS NULL THEN
    RAISE EXCEPTION 'حساب الموظف غير موجود أو غير نشط';
  END IF;
  IF v_role_code <> 'ADMIN'
     AND COALESCE(v_permissions -> 'sales_cancel', 'false'::jsonb) <> 'true'::jsonb THEN
    RAISE EXCEPTION 'ليس لديك صلاحية إلغاء الفواتير';
  END IF;

  SELECT * INTO v_inv
  FROM public.sales_invoices
  WHERE id = p_invoice_id
    AND organization_id = v_profile_org_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'الفاتورة غير موجودة في المؤسسة الحالية';
  END IF;

  IF v_inv.status = 'DRAFT' THEN
    v_paid := LEAST(COALESCE(v_inv.paid_amount, 0), COALESCE(v_inv.total_amount, 0));

    UPDATE public.sales_invoices
    SET status = 'CANCELLED',
        paid_amount = v_paid,
        cancelled_by = p_cancelled_by,
        cancelled_at = now(),
        cancellation_reason = NULLIF(BTRIM(COALESCE(p_reason, '')), ''),
        updated_at = now()
    WHERE id = p_invoice_id;

    INSERT INTO public.audit_logs (
      organization_id, user_id, action, entity_name, entity_id, old_values, new_values
    ) VALUES (
      v_inv.organization_id,
      p_cancelled_by,
      'CANCEL_DRAFT_INVOICE',
      'sales_invoices',
      v_inv.id,
      jsonb_build_object('status', v_inv.status, 'invoice_number', v_inv.invoice_number),
      jsonb_build_object('status', 'CANCELLED', 'reason', NULLIF(BTRIM(COALESCE(p_reason, '')), ''), 'paid_amount', v_paid)
    );

    RETURN jsonb_build_object(
      'success', true,
      'invoice_id', v_inv.id,
      'invoice_number', v_inv.invoice_number,
      'status', 'CANCELLED'
    );
  END IF;

  RAISE EXCEPTION 'لا يمكن إلغاء مسودة لأنها ليست مسودة؛ استخدم الإجراء الخاص بالفواتير المعتمدة';
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_cancel_sales_invoice(UUID, UUID, TEXT, BOOLEAN) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_cancel_sales_invoice(UUID, UUID, TEXT, BOOLEAN) TO authenticated;

CREATE OR REPLACE FUNCTION public.rpc_approve_sales_invoice_secure(
  p_invoice_id UUID,
  p_approved_by UUID
) RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_invoice_org_id UUID;
  v_profile_org_id UUID;
  v_role_code TEXT;
  v_permissions JSONB;
  v_inv RECORD;
  v_customer RECORD;
  v_sub_customer RECORD;
  v_remaining NUMERIC(15,2);
  v_new_balance NUMERIC(15,2);
BEGIN
  IF auth.uid() IS NULL OR p_approved_by IS DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION 'يجب تسجيل الدخول بحساب الموظف المعتمد';
  END IF;

  SELECT organization_id, role_code, permissions_json
  INTO v_profile_org_id, v_role_code, v_permissions
  FROM public.profiles
  WHERE id = auth.uid() AND is_active = true;

  IF v_profile_org_id IS NULL THEN
    RAISE EXCEPTION 'حساب الموظف غير موجود أو غير نشط';
  END IF;

  IF v_role_code <> 'ADMIN'
     AND COALESCE(v_permissions -> 'sales_approve', 'false'::jsonb) <> 'true'::jsonb THEN
    RAISE EXCEPTION 'ليس لديك صلاحية اعتماد الفواتير';
  END IF;

  SELECT * INTO v_inv
  FROM public.sales_invoices
  WHERE id = p_invoice_id
  FOR UPDATE;

  IF v_inv.id IS NULL OR v_inv.organization_id IS DISTINCT FROM v_profile_org_id THEN
    RAISE EXCEPTION 'الفاتورة غير موجودة في المؤسسة الحالية';
  END IF;

  v_remaining := GREATEST(0, COALESCE(v_inv.remaining_balance, v_inv.total_amount - v_inv.paid_amount));

  IF COALESCE(v_inv.paid_amount, 0) > COALESCE(v_inv.total_amount, 0) THEN
    RAISE EXCEPTION 'المبلغ المدفوع يتجاوز إجمالي الفاتورة';
  END IF;

  IF v_inv.customer_id IS NOT NULL AND v_remaining > 0 THEN
    SELECT * INTO v_customer
    FROM public.customers
    WHERE id = v_inv.customer_id
      AND organization_id = v_profile_org_id;

    IF v_customer.id IS NULL THEN
      RAISE EXCEPTION 'العميل المرتبط بالفاتورة غير موجود';
    END IF;

    v_new_balance := COALESCE(v_customer.current_balance, 0) + v_remaining;

    IF COALESCE(v_customer.credit_limit, 0) > 0
       AND v_new_balance > v_customer.credit_limit THEN
      RAISE EXCEPTION 'رصيد العميل سيتجاوز حد الائتمان. المتاح: % ج.م، المطلوب آجلاً: % ج.م',
        GREATEST(0, v_customer.credit_limit - v_customer.current_balance), v_remaining;
    END IF;

    IF v_inv.sub_customer_id IS NOT NULL THEN
      SELECT * INTO v_sub_customer
      FROM public.customers
      WHERE id = v_inv.sub_customer_id
        AND organization_id = v_profile_org_id;

      IF v_sub_customer.id IS NOT NULL
         AND COALESCE(v_sub_customer.sub_credit_limit, 0) > 0
         AND v_sub_customer.current_balance + v_remaining > v_sub_customer.sub_credit_limit THEN
        RAISE EXCEPTION 'المبلغ الآجل يتجاوز الحد المسموح للعميل الفرعي';
      END IF;
    END IF;
  END IF;

  RETURN public.rpc_approve_sales_invoice(p_invoice_id, p_approved_by);
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_approve_sales_invoice(UUID, UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rpc_approve_sales_invoice_secure(UUID, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_approve_sales_invoice_secure(UUID, UUID) TO authenticated;
