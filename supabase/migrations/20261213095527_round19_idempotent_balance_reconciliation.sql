-- Round 19: idempotent, append-only reconciliation for sales-return stock movements.
-- Existing stock_movement rows are never updated or deleted. Corrections are signed rows.

CREATE TABLE IF NOT EXISTS public.stock_reconciliation_audits (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  product_id UUID NOT NULL REFERENCES public.products(id),
  warehouse_id UUID NOT NULL REFERENCES public.warehouses(id),
  old_balance NUMERIC(15,3) NOT NULL,
  new_balance NUMERIC(15,3) NOT NULL,
  desired_balance NUMERIC(15,3) NOT NULL,
  movement_ids UUID[] NOT NULL DEFAULT '{}',
  movement_sources JSONB NOT NULL DEFAULT '[]'::jsonb,
  reversed_at TIMESTAMPTZ,
  reversed_by UUID REFERENCES public.profiles(id),
  reversal_reason TEXT,
  created_by UUID REFERENCES public.profiles(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.stock_reconciliation_audits ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS stock_reconciliation_audits_org_read ON public.stock_reconciliation_audits;
CREATE POLICY stock_reconciliation_audits_org_read ON public.stock_reconciliation_audits
FOR SELECT TO authenticated
USING (
  organization_id = (SELECT organization_id FROM public.profiles WHERE id = auth.uid())
);

DROP POLICY IF EXISTS stock_reconciliation_audits_org_insert ON public.stock_reconciliation_audits
;
CREATE POLICY stock_reconciliation_audits_org_insert ON public.stock_reconciliation_audits
FOR INSERT TO authenticated
WITH CHECK (
  organization_id = (SELECT organization_id FROM public.profiles WHERE id = auth.uid())
);

CREATE OR REPLACE FUNCTION public.rpc_reconcile_sales_return_movements()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_profile RECORD;
  v_scope RECORD;
  v_desired_return NUMERIC(15,3);
  v_current_return NUMERIC(15,3);
  v_full_current NUMERIC(15,3);
  v_desired_full NUMERIC(15,3);
  v_old NUMERIC(15,3);
  v_delta NUMERIC(15,3);
  v_movement_id UUID;
  v_movement_ids UUID[] := '{}';
  v_audit_id UUID;
  v_sources JSONB;
  v_count INTEGER := 0;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'يجب تسجيل الدخول أولًا';
  END IF;

  SELECT * INTO v_profile
  FROM public.profiles
  WHERE id = auth.uid() AND is_active = true;

  IF v_profile.id IS NULL THEN
    RAISE EXCEPTION 'حساب الموظف غير موجود أو غير نشط';
  END IF;
  IF NOT public.user_has_permission('inventory_adjust') THEN
    RAISE EXCEPTION 'ليس لديك صلاحية تسوية أرصدة المخزون';
  END IF;

  FOR v_scope IN
    SELECT DISTINCT sm.organization_id, sm.warehouse_id, sm.product_id
    FROM public.stock_movements sm
    JOIN public.sales_returns sr ON sr.id = sm.source_doc_id
    WHERE sm.organization_id = v_profile.organization_id
      AND sm.source_doc_type IN ('SALES_RETURN', 'SALES_RETURN_CORRECTION', 'SALES_RETURN_VOID', 'STOCK_RECONCILIATION')
  LOOP
    v_sources := '[]'::jsonb;
    v_movement_ids := '{}';

    SELECT COALESCE(SUM(srl.returned_quantity * sil.conversion_factor), 0)
    INTO v_desired_return
    FROM public.sales_returns sr
    JOIN public.sales_return_lines srl ON srl.sales_return_id = sr.id
    JOIN public.sales_invoice_lines sil ON sil.id = srl.original_line_id
    WHERE sr.organization_id = v_scope.organization_id
      AND sr.status = 'APPROVED'
      AND srl.target_warehouse_id = v_scope.warehouse_id
      AND srl.product_id = v_scope.product_id;

    SELECT COALESCE(SUM(sm.quantity), 0)
    INTO v_current_return
    FROM public.stock_movements sm
    WHERE sm.organization_id = v_scope.organization_id
      AND sm.warehouse_id = v_scope.warehouse_id
      AND sm.product_id = v_scope.product_id
      AND sm.source_doc_type IN ('SALES_RETURN', 'SALES_RETURN_CORRECTION', 'SALES_RETURN_VOID', 'STOCK_RECONCILIATION');

    SELECT COALESCE(SUM(sm.quantity), 0)
    INTO v_full_current
    FROM public.stock_movements sm
    WHERE sm.organization_id = v_scope.organization_id
      AND sm.warehouse_id = v_scope.warehouse_id
      AND sm.product_id = v_scope.product_id;

    v_old := v_full_current;
    v_desired_full := round(v_full_current - v_current_return + v_desired_return, 3);
    v_delta := round(v_desired_full - v_full_current, 3);

    IF v_delta <> 0 THEN
      INSERT INTO public.stock_movements (
        organization_id, warehouse_id, product_id, movement_type, quantity,
        unit_cost_allocated, source_doc_type, source_doc_id, created_by
      ) VALUES (
        v_scope.organization_id, v_scope.warehouse_id, v_scope.product_id,
        CASE WHEN v_delta > 0 THEN 'ADJUSTMENT_ADD'::movement_type_enum ELSE 'ADJUSTMENT_SUB'::movement_type_enum END,
        v_delta, 0, 'STOCK_RECONCILIATION', v_scope.product_id, auth.uid()
      ) RETURNING id INTO v_movement_id;

      v_movement_ids := array_append(v_movement_ids, v_movement_id);

      SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'movement_id', sm.id,
        'source_doc_type', sm.source_doc_type,
        'source_doc_id', sm.source_doc_id,
        'quantity', sm.quantity,
        'movement_at', sm.movement_at
      ) ORDER BY sm.movement_at), '[]'::jsonb)
      INTO v_sources
      FROM public.stock_movements sm
      WHERE sm.organization_id = v_scope.organization_id
        AND sm.warehouse_id = v_scope.warehouse_id
        AND sm.product_id = v_scope.product_id
        AND sm.source_doc_type IN ('SALES_RETURN', 'SALES_RETURN_CORRECTION', 'SALES_RETURN_VOID', 'STOCK_RECONCILIATION');

      INSERT INTO public.stock_reconciliation_audits (
        organization_id, product_id, warehouse_id, old_balance, new_balance,
        desired_balance, movement_ids, movement_sources, created_by
      ) VALUES (
        v_scope.organization_id, v_scope.product_id, v_scope.warehouse_id,
        v_old, v_desired_full, v_desired_full, v_movement_ids, v_sources, auth.uid()
      ) RETURNING id INTO v_audit_id;

      INSERT INTO public.audit_logs (
        organization_id, user_id, action, entity_name, entity_id,
        old_values, new_values
      ) VALUES (
        v_scope.organization_id, auth.uid(), 'STOCK_BALANCE_RECOMPUTE',
        'stock_movements', v_scope.product_id,
        jsonb_build_object('balance', v_old, 'warehouse_id', v_scope.warehouse_id, 'product_id', v_scope.product_id),
        jsonb_build_object(
          'balance', v_desired_full,
          'warehouse_id', v_scope.warehouse_id,
          'product_id', v_scope.product_id,
          'desired_return_movements', v_desired_return,
          'used_movements', v_sources,
          'correction_movement_ids', v_movement_ids,
          'reconciliation_audit_id', v_audit_id,
          'reversible', true
        )
      );

      v_count := v_count + 1;
    END IF;
  END LOOP;

  RETURN jsonb_build_object('success', true, 'corrected_scopes', v_count);
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_reconcile_sales_return_movements() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_reconcile_sales_return_movements() TO authenticated;

CREATE OR REPLACE FUNCTION public.rpc_reverse_stock_reconciliation(
  p_audit_id UUID,
  p_reason TEXT
) RETURNS JSONB
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_profile RECORD;
  v_audit RECORD;
  v_correction UUID;
  v_correction_qty NUMERIC(15,3);
  v_new_id UUID;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'يجب تسجيل الدخول أولًا'; END IF;
  IF trim(COALESCE(p_reason, '')) = '' THEN RAISE EXCEPTION 'سبب عكس التسوية مطلوب'; END IF;

  SELECT * INTO v_profile FROM public.profiles WHERE id = auth.uid() AND is_active = true;
  IF v_profile.id IS NULL THEN RAISE EXCEPTION 'حساب الموظف غير موجود أو غير نشط'; END IF;
  IF NOT public.user_has_permission('inventory_adjust') THEN RAISE EXCEPTION 'ليس لديك صلاحية عكس تسويات المخزون'; END IF;

  SELECT * INTO v_audit
  FROM public.stock_reconciliation_audits
  WHERE id = p_audit_id;

  IF v_audit.id IS NULL THEN RAISE EXCEPTION 'سجل تسوية المخزون غير موجود'; END IF;
  IF v_audit.organization_id <> v_profile.organization_id THEN RAISE EXCEPTION 'لا يمكن عكس تسوية لمؤسسة أخرى'; END IF;
  IF v_audit.reversed_at IS NOT NULL THEN RAISE EXCEPTION 'تم عكس هذه التسوية مسبقًا'; END IF;

  FOREACH v_correction IN ARRAY v_audit.movement_ids
  LOOP
    SELECT quantity INTO v_correction_qty
    FROM public.stock_movements
    WHERE id = v_correction;

    IF v_correction_qty IS NOT NULL AND v_correction_qty <> 0 THEN
      INSERT INTO public.stock_movements (
        organization_id, warehouse_id, product_id, movement_type, quantity,
        unit_cost_allocated, source_doc_type, source_doc_id, created_by
      ) VALUES (
        v_audit.organization_id, v_audit.warehouse_id, v_audit.product_id,
        CASE WHEN v_correction_qty < 0 THEN 'ADJUSTMENT_ADD'::movement_type_enum ELSE 'ADJUSTMENT_SUB'::movement_type_enum END,
        -v_correction_qty, 0, 'STOCK_RECONCILIATION_REVERSAL', v_audit.id, auth.uid()
      ) RETURNING id INTO v_new_id;
    END IF;
  END LOOP;

  UPDATE public.stock_reconciliation_audits
  SET reversed_at = now(), reversed_by = auth.uid(), reversal_reason = btrim(p_reason)
  WHERE id = p_audit_id;

  INSERT INTO public.audit_logs (
    organization_id, user_id, action, entity_name, entity_id, old_values, new_values
  ) VALUES (
    v_audit.organization_id, auth.uid(), 'STOCK_BALANCE_RECOMPUTE_REVERSE',
    'stock_reconciliation_audits', v_audit.id,
    jsonb_build_object('status', 'ACTIVE', 'new_balance', v_audit.new_balance),
    jsonb_build_object('status', 'REVERSED', 'reason', btrim(p_reason), 'old_balance', v_audit.old_balance)
  );

  RETURN jsonb_build_object('success', true, 'reconciliationAuditId', p_audit_id);
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_reverse_stock_reconciliation(UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_reverse_stock_reconciliation(UUID, TEXT) TO authenticated;
