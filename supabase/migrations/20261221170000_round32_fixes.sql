-- ============================================================================
-- Round 32 Fixes Migration
-- 1. P0-1: Capitalise freight/unloading/weighing into products.replacement_cost
--    and stock_movements / inventory_cost_layers on goods receipt posting.
-- 2. P1-1: Require non-empty reason in rpc_adjust_stock_atomic.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.rpc_receive_goods_with_layers_core(p_receipt_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_rcpt RECORD;
  v_line RECORD;
  v_total_freight NUMERIC(15,2) := 0.00;
  v_total_unloading NUMERIC(15,2) := 0.00;
  v_total_weighing NUMERIC(15,2) := 0.00;
  v_total_base_qty NUMERIC(15,3) := 0.00;
  v_unit_freight NUMERIC(15,4);
  v_unit_unloading NUMERIC(15,4);
  v_unit_weighing NUMERIC(15,4);
  v_line_goods_total NUMERIC(15,2);
  v_line_landed_total NUMERIC(15,2);
  v_landed_unit_cost NUMERIC(15,4);
  v_layer_id UUID;
  v_doc_at TIMESTAMPTZ;
  v_supplier_goods_total NUMERIC(15,2) := 0.00;
BEGIN
  SELECT * INTO v_rcpt FROM public.goods_receipts WHERE id = p_receipt_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'إذن الاستلام غير موجود'; END IF;

  v_doc_at := (v_rcpt.receipt_date::timestamp + time '12:00:00') AT TIME ZONE 'Africa/Cairo';

  SELECT
    COALESCE(SUM(CASE WHEN expense_type = 'FREIGHT' THEN amount ELSE 0 END), 0),
    COALESCE(SUM(CASE WHEN expense_type = 'UNLOADING_MASHAL' THEN amount ELSE 0 END), 0),
    COALESCE(SUM(CASE WHEN expense_type = 'WEIGHING' THEN amount ELSE 0 END), 0)
  INTO v_total_freight, v_total_unloading, v_total_weighing
  FROM public.goods_receipt_expenses
  WHERE goods_receipt_id = p_receipt_id;

  SELECT COALESCE(SUM(base_unit_qty), 0) INTO v_total_base_qty
  FROM public.goods_receipt_lines
  WHERE goods_receipt_id = p_receipt_id;

  FOR v_line IN SELECT * FROM public.goods_receipt_lines WHERE goods_receipt_id = p_receipt_id FOR UPDATE
  LOOP
    IF v_total_base_qty > 0 THEN
      v_unit_freight := v_total_freight / v_total_base_qty;
      v_unit_unloading := v_total_unloading / v_total_base_qty;
      v_unit_weighing := v_total_weighing / v_total_base_qty;
    ELSE
      v_unit_freight := 0.0000;
      v_unit_unloading := 0.0000;
      v_unit_weighing := 0.0000;
    END IF;

    v_line_goods_total := COALESCE(v_line.received_qty_entered, 0) * COALESCE(v_line.purchase_unit_price, 0);
    v_supplier_goods_total := v_supplier_goods_total + v_line_goods_total;

    IF COALESCE(v_line.base_unit_qty, 0) > 0 THEN
      v_line_landed_total := v_line_goods_total
        + ((v_unit_freight + v_unit_unloading + v_unit_weighing) * v_line.base_unit_qty);
      v_landed_unit_cost := round(v_line_landed_total / v_line.base_unit_qty, 4);
    ELSE
      v_line_landed_total := v_line_goods_total;
      v_landed_unit_cost := COALESCE(v_line.purchase_unit_price, 0);
    END IF;

    UPDATE public.goods_receipt_lines
    SET allocated_freight_unit = round(v_unit_freight, 4),
        allocated_unloading_unit = round(v_unit_unloading + v_unit_weighing, 4),
        total_line_cost = round(v_line_landed_total, 2)
    WHERE id = v_line.id;

    INSERT INTO public.inventory_cost_layers (
      organization_id, warehouse_id, product_id, goods_receipt_line_id,
      initial_qty, remaining_qty, purchase_unit_price, landed_cost_unit, total_unit_cost, is_exhausted, received_at
    ) VALUES (
      v_rcpt.organization_id, v_rcpt.warehouse_id, v_line.product_id, v_line.id,
      v_line.base_unit_qty, v_line.base_unit_qty, v_line.purchase_unit_price,
      round(v_unit_freight + v_unit_unloading + v_unit_weighing, 4),
      v_landed_unit_cost,
      false, v_doc_at
    ) RETURNING id INTO v_layer_id;

    INSERT INTO public.stock_movements (
      organization_id, warehouse_id, product_id, product_size_id, size_label_snap, movement_type, quantity,
      unit_cost_allocated, source_doc_type, source_doc_id, movement_at, created_by
    ) VALUES (
      v_rcpt.organization_id, v_rcpt.warehouse_id, v_line.product_id,
      v_line.product_size_id, v_line.size_label_snap,
      'PURCHASE_RECEIPT', v_line.base_unit_qty,
      v_landed_unit_cost,
      'GOODS_RECEIPT', v_rcpt.id, v_doc_at, v_rcpt.received_by
    );

    -- P0-1: Keep product current supply cost (replacement_cost) synced with landed cost
    UPDATE public.products
    SET replacement_cost = round(v_landed_unit_cost, 2),
        updated_at = now()
    WHERE id = v_line.product_id
      AND organization_id = v_rcpt.organization_id;

    IF v_line.product_size_id IS NOT NULL THEN
      UPDATE public.product_sizes
      SET stock_qty = stock_qty + v_line.base_unit_qty,
          updated_at = now()
      WHERE id = v_line.product_size_id;
    END IF;
  END LOOP;

  -- Supplier balance increases by goods value (not third-party freight/unloading/weighing)
  IF v_rcpt.supplier_id IS NOT NULL THEN
    UPDATE public.suppliers
    SET current_balance = current_balance + v_supplier_goods_total,
        updated_at = now()
    WHERE id = v_rcpt.supplier_id;
  END IF;

  UPDATE public.goods_receipts
  SET status = 'APPROVED'
  WHERE id = p_receipt_id;

  RETURN jsonb_build_object(
    'success', true,
    'receipt_id', v_rcpt.id,
    'receipt_number', v_rcpt.receipt_number,
    'status', 'APPROVED'
  );
END;
$function$;

-- P1-1: Enforce mandatory reason in rpc_adjust_stock_atomic
CREATE OR REPLACE FUNCTION public.rpc_adjust_stock_atomic(
  p_organization_id uuid,
  p_warehouse_id uuid,
  p_product_id uuid,
  p_entered_unit_id uuid,
  p_adjustment_type text,
  p_entered_quantity numeric,
  p_reason text,
  p_product_size_id uuid DEFAULT NULL::uuid
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_profile RECORD;
  v_product RECORD;
  v_size_label VARCHAR(80);
  v_factor NUMERIC(18,6) := 1;
  v_base_quantity NUMERIC(15,3);
  v_current NUMERIC(15,3);
  v_movement_id UUID;
  v_movement_type movement_type_enum;
  v_signed_quantity NUMERIC(15,3);
  v_clean_reason TEXT;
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
  IF v_profile.organization_id <> p_organization_id THEN
    RAISE EXCEPTION 'لا يمكن تنفيذ تسوية لمؤسسة أخرى';
  END IF;
  IF v_profile.role_code <> 'ADMIN' AND NOT public.user_has_permission('inventory_adjust') THEN
    RAISE EXCEPTION 'ليس لديك صلاحية تسوية المخزون';
  END IF;
  IF p_entered_quantity IS NULL OR p_entered_quantity <= 0 THEN
    RAISE EXCEPTION 'الكمية يجب أن تكون أكبر من الصفر';
  END IF;
  IF p_adjustment_type IS NULL OR p_adjustment_type NOT IN ('ADD', 'SUB') THEN
    RAISE EXCEPTION 'نوع تسوية المخزون غير معروف';
  END IF;

  v_clean_reason := trim(COALESCE(p_reason, ''));
  IF char_length(v_clean_reason) < 3 THEN
    RAISE EXCEPTION 'سبب التسوية الجردية مطلوب (3 أحرف على الأقل)';
  END IF;

  SELECT * INTO v_product
  FROM public.products
  WHERE id = p_product_id AND organization_id = p_organization_id;

  IF v_product.id IS NULL THEN
    RAISE EXCEPTION 'الصنف غير موجود أو لا يتبع المؤسسة الحالية';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.warehouses
    WHERE id = p_warehouse_id AND organization_id = p_organization_id
  ) THEN
    RAISE EXCEPTION 'المخزن غير موجود أو لا يتبع المؤسسة الحالية';
  END IF;

  IF p_product_size_id IS NOT NULL THEN
    SELECT size_label INTO v_size_label
    FROM public.product_sizes
    WHERE id = p_product_size_id AND product_id = p_product_id AND organization_id = p_organization_id;
    IF v_size_label IS NULL THEN
      RAISE EXCEPTION 'المقاس المحدد غير مرتبط بهذا الصنف';
    END IF;
  END IF;

  IF p_entered_unit_id <> v_product.base_unit_id THEN
    SELECT c.multiplier INTO v_factor
    FROM public.product_unit_conversions c
    WHERE c.product_id = p_product_id
      AND c.from_unit_id = p_entered_unit_id
      AND c.to_unit_id = v_product.base_unit_id
      AND c.is_active = true
    ORDER BY c.version DESC, c.effective_from DESC
    LIMIT 1;

    IF v_factor IS NULL THEN
      SELECT 1 / c.multiplier INTO v_factor
      FROM public.product_unit_conversions c
      WHERE c.product_id = p_product_id
        AND c.from_unit_id = v_product.base_unit_id
        AND c.to_unit_id = p_entered_unit_id
        AND c.is_active = true
        AND c.multiplier > 0
      ORDER BY c.version DESC, c.effective_from DESC
      LIMIT 1;
    END IF;

    IF v_factor IS NULL OR v_factor <= 0 THEN
      RAISE EXCEPTION 'لا يوجد معامل تحويل ساري للصنف بين الوحدة المدخلة ووحدة الأساس';
    END IF;
  END IF;

  v_base_quantity := round(p_entered_quantity * v_factor, 3);
  IF v_base_quantity <= 0 THEN
    RAISE EXCEPTION 'الكمية المحولة إلى وحدة الأساس يجب أن تكون أكبر من الصفر';
  END IF;

  SELECT balance INTO v_current
  FROM public.stock_balances
  WHERE organization_id = p_organization_id
    AND warehouse_id = p_warehouse_id
    AND product_id = p_product_id
  FOR UPDATE;

  IF NOT FOUND THEN
    SELECT COALESCE(SUM(quantity), 0) INTO v_current
    FROM public.stock_movements
    WHERE organization_id = p_organization_id
      AND warehouse_id = p_warehouse_id
      AND product_id = p_product_id;
  END IF;

  IF p_adjustment_type = 'SUB' AND v_current < v_base_quantity THEN
    RAISE EXCEPTION 'الكمية أكبر من الرصيد المتاح: % بوحدة الأساس', round(v_current, 3);
  END IF;

  v_movement_type := CASE WHEN p_adjustment_type = 'ADD' THEN 'ADJUSTMENT_ADD'::movement_type_enum ELSE 'ADJUSTMENT_SUB'::movement_type_enum END;
  v_signed_quantity := CASE WHEN p_adjustment_type = 'ADD' THEN v_base_quantity ELSE -v_base_quantity END;

  INSERT INTO public.stock_movements (
    organization_id, warehouse_id, product_id, product_size_id, size_label_snap, movement_type, quantity,
    unit_cost_allocated, source_doc_type, source_doc_id, created_by
  ) VALUES (
    p_organization_id, p_warehouse_id, p_product_id, p_product_size_id, v_size_label, v_movement_type, v_signed_quantity,
    COALESCE(v_product.replacement_cost, 0), 'STOCK_ADJUSTMENT', p_product_id, auth.uid()
  )
  RETURNING id INTO v_movement_id;

  IF p_product_size_id IS NOT NULL THEN
    UPDATE public.product_sizes
    SET stock_qty = GREATEST(0, COALESCE(stock_qty, 0) + v_signed_quantity),
        updated_at = now()
    WHERE id = p_product_size_id;
  END IF;

  IF p_adjustment_type = 'ADD' THEN
    INSERT INTO public.inventory_cost_layers (
      organization_id, warehouse_id, product_id, initial_qty, remaining_qty,
      purchase_unit_price, landed_cost_unit, total_unit_cost, is_exhausted, received_at
    ) VALUES (
      p_organization_id, p_warehouse_id, p_product_id, v_base_quantity, v_base_quantity,
      COALESCE(v_product.replacement_cost, 0), 0, COALESCE(v_product.replacement_cost, 0), false, now()
    );
  END IF;

  INSERT INTO public.audit_logs (
    organization_id, user_id, action, entity_name, entity_id, old_values, new_values
  ) VALUES (
    p_organization_id, auth.uid(), 'ADJUST_STOCK', 'stock_movements', v_movement_id,
    jsonb_build_object(
      'product_id', p_product_id,
      'warehouse_id', p_warehouse_id,
      'adjustment_type', p_adjustment_type,
      'entered_quantity', p_entered_quantity,
      'base_quantity', v_base_quantity,
      'balance_before', v_current,
      'product_size_id', p_product_size_id,
      'reason', v_clean_reason
    ),
    jsonb_build_object('balance_after', v_current + v_signed_quantity)
  );

  RETURN jsonb_build_object('success', true, 'movementId', v_movement_id, 'baseQuantity', v_base_quantity, 'balanceAfter', v_current + v_signed_quantity);
END;
$function$;
