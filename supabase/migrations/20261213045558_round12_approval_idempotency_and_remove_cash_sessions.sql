-- Round 12: make invoice approval idempotent and remove cash shift sessions.

CREATE TABLE IF NOT EXISTS public.sales_approval_idempotency (
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  idempotency_key TEXT NOT NULL,
  invoice_id UUID NOT NULL REFERENCES public.sales_invoices(id) ON DELETE CASCADE,
  approved_by UUID NOT NULL REFERENCES public.profiles(id),
  approved_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, idempotency_key)
);

ALTER TABLE public.sales_approval_idempotency ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.sales_approval_idempotency FROM PUBLIC, anon, authenticated;

DROP FUNCTION IF EXISTS public.rpc_approve_sales_invoice_secure(UUID, UUID);

CREATE OR REPLACE FUNCTION public.rpc_approve_sales_invoice_secure(
  p_invoice_id UUID,
  p_approved_by UUID,
  p_idempotency_key TEXT DEFAULT NULL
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
  v_result JSONB;
  v_key TEXT;
  v_existing RECORD;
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

  v_key := COALESCE(NULLIF(BTRIM(p_idempotency_key), ''), 'invoice:' || p_invoice_id::TEXT);

  SELECT invoice_id, approved_by
  INTO v_existing
  FROM public.sales_approval_idempotency
  WHERE organization_id = v_profile_org_id
    AND idempotency_key = v_key;

  IF v_existing.invoice_id IS NOT NULL THEN
    RAISE EXCEPTION 'تم اعتماد هذه الفاتورة مسبقًا؛ لا يمكن الاعتماد مرتين لنفس الطلب';
  END IF;

  IF v_inv.status IN ('APPROVED', 'COMPLETED') THEN
    RAISE EXCEPTION 'تم اعتماد هذه الفاتورة مسبقًا؛ لا يمكن الاعتماد مرتين لنفس الطلب';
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

  v_result := public.rpc_approve_sales_invoice(p_invoice_id, p_approved_by);

  INSERT INTO public.sales_approval_idempotency (
    organization_id, idempotency_key, invoice_id, approved_by
  ) VALUES (
    v_profile_org_id, v_key, p_invoice_id, auth.uid()
  );

  RETURN v_result;
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_approve_sales_invoice_secure(UUID, UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_approve_sales_invoice_secure(UUID, UUID, TEXT) TO authenticated;

DROP INDEX IF EXISTS public.uq_cash_sessions_one_open_per_cashbox;
DROP TABLE IF EXISTS public.cash_sessions CASCADE;

UPDATE public.organizations
SET settings = COALESCE(settings, '{}'::jsonb) - 'shift_mode';

UPDATE public.profiles
SET permissions_json = COALESCE(permissions_json, '{}'::jsonb) - 'finance_close_shift';
