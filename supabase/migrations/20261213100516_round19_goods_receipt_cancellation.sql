-- Round 19: atomic goods-receipt cancellation.
-- Existing receipts, lines, stock movements and cost layers are preserved.

ALTER TABLE public.goods_receipts
  ADD COLUMN IF NOT EXISTS status VARCHAR(20) NOT NULL DEFAULT 'RECEIVED',
  ADD COLUMN IF NOT EXISTS cancelled_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS cancelled_by UUID REFERENCES public.profiles(id),
  ADD COLUMN IF NOT EXISTS cancellation_reason TEXT;

ALTER TABLE public.goods_receipts
  DROP CONSTRAINT IF EXISTS goods_receipts_status_check;
ALTER TABLE public.goods_receipts
  ADD CONSTRAINT goods_receipts_status_check CHECK (status IN ('RECEIVED', 'CANCELLED'));

CREATE OR REPLACE FUNCTION public.rpc_cancel_goods_receipt(
  p_receipt_id UUID,
  p_reason TEXT
) RETURNS JSONB
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_profile RECORD;
  v_receipt RECORD;
  v_line RECORD;
  v_current NUMERIC(15,3);
  v_total NUMERIC(15,2);
  v_movement_ids UUID[] := '{}';
  v_movement_id UUID;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'يجب تسجيل الدخول أولًا'; END IF;
  IF trim(COALESCE(p_reason, '')) = '' THEN RAISE EXCEPTION 'سبب إلغاء إذن الاستلام مطلوب'; END IF;

  SELECT * INTO v_profile
  FROM public.profiles
  WHERE id = auth.uid() AND is_active = true;
  IF v_profile.id IS NULL THEN RAISE EXCEPTION 'حساب الموظف غير موجود أو غير نشط'; END IF;
  IF NOT public.user_has_permission('purchases_create') THEN RAISE EXCEPTION 'ليس لديك صلاحية إلغاء أذون الاستلام'; END IF;

  SELECT * INTO v_receipt
  FROM public.goods_receipts
  WHERE id = p_receipt_id
  FOR UPDATE;

  IF v_receipt.id IS NULL THEN RAISE EXCEPTION 'إذن الاستلام غير موجود'; END IF;
  IF v_receipt.organization_id <> v_profile.organization_id THEN RAISE EXCEPTION 'لا يمكن إلغاء إذن استلام لمؤسسة أخرى'; END IF;
  IF v_receipt.status = 'CANCELLED' THEN RAISE EXCEPTION 'تم إلغاء إذن الاستلام مسبقًا'; END IF;

  FOR v_line IN
    SELECT * FROM public.goods_receipt_lines
    WHERE goods_receipt_id = p_receipt_id
    FOR UPDATE
  LOOP
    SELECT COALESCE(SUM(quantity), 0)
    INTO v_current
    FROM public.stock_movements
    WHERE organization_id = v_receipt.organization_id
      AND warehouse_id = v_receipt.warehouse_id
      AND product_id = v_line.product_id;

    IF v_current < v_line.base_unit_qty THEN
      RAISE EXCEPTION 'لا يمكن إلغاء إذن الاستلام: رصيد الصنف % أقل من كمية الاستلام % بوحدة الأساس', round(v_current,3), round(v_line.base_unit_qty,3);
    END IF;
  END LOOP;

  SELECT COALESCE(SUM(total_line_cost), 0)
  INTO v_total
  FROM public.goods_receipt_lines
  WHERE goods_receipt_id = p_receipt_id;

  UPDATE public.goods_receipts
  SET status = 'CANCELLED',
      cancelled_at = now(),
      cancelled_by = auth.uid(),
      cancellation_reason = btrim(p_reason)
  WHERE id = p_receipt_id;

  FOR v_line IN
    SELECT * FROM public.goods_receipt_lines
    WHERE goods_receipt_id = p_receipt_id
  LOOP
    INSERT INTO public.stock_movements (
      organization_id, warehouse_id, product_id, movement_type, quantity,
      unit_cost_allocated, source_doc_type, source_doc_id, created_by
    ) VALUES (
      v_receipt.organization_id, v_receipt.warehouse_id, v_line.product_id,
      'ADJUSTMENT_SUB', -v_line.base_unit_qty,
      COALESCE(v_line.purchase_unit_price, 0), 'GOODS_RECEIPT_REVERSAL', p_receipt_id, auth.uid()
    ) RETURNING id INTO v_movement_id;

    v_movement_ids := array_append(v_movement_ids, v_movement_id);
  END LOOP;

  IF v_receipt.supplier_id IS NOT NULL THEN
    UPDATE public.suppliers
    SET current_balance = current_balance - v_total,
        updated_at = now()
    WHERE id = v_receipt.supplier_id
      AND organization_id = v_receipt.organization_id;
  END IF;

  INSERT INTO public.audit_logs (
    organization_id, user_id, action, entity_name, entity_id, old_values, new_values
  ) VALUES (
    v_receipt.organization_id, auth.uid(), 'CANCEL_GOODS_RECEIPT',
    'goods_receipts', v_receipt.id,
    jsonb_build_object('status', 'RECEIVED', 'receipt_number', v_receipt.receipt_number),
    jsonb_build_object(
      'status', 'CANCELLED', 'reason', btrim(p_reason),
      'supplier_balance_reversal', v_total,
      'stock_movement_ids', v_movement_ids
    )
  );

  RETURN jsonb_build_object(
    'success', true,
    'receiptId', p_receipt_id,
    'supplierBalanceReversal', v_total,
    'stockMovementIds', v_movement_ids
  );
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_cancel_goods_receipt(UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_cancel_goods_receipt(UUID, TEXT) TO authenticated;

CREATE INDEX IF NOT EXISTS idx_goods_receipts_status_org
  ON public.goods_receipts(status, organization_id);
