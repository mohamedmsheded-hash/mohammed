-- Round 18: atomic base-unit stock adjustments and warehouse transfers.

CREATE OR REPLACE FUNCTION public.rpc_adjust_stock_atomic(
  p_organization_id UUID,
  p_warehouse_id UUID,
  p_product_id UUID,
  p_entered_unit_id UUID,
  p_adjustment_type TEXT,
  p_entered_quantity NUMERIC,
  p_reason TEXT
) RETURNS JSONB
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_profile RECORD;
  v_product RECORD;
  v_factor NUMERIC(18,6) := 1;
  v_base_quantity NUMERIC(15,3);
  v_current NUMERIC(15,3);
  v_movement_id UUID;
  v_movement_type movement_type_enum;
  v_signed_quantity NUMERIC(15,3);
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
  IF NOT public.user_has_permission('inventory_adjust') THEN
    RAISE EXCEPTION 'ليس لديك صلاحية تسوية المخزون';
  END IF;
  IF p_entered_quantity IS NULL OR p_entered_quantity <= 0 THEN
    RAISE EXCEPTION 'الكمية يجب أن تكون أكبر من الصفر';
  END IF;
  IF p_adjustment_type NOT IN ('ADD', 'SUB') THEN
    RAISE EXCEPTION 'نوع تسوية المخزون غير معروف';
  END IF;

  SELECT * INTO v_product
  FROM public.products
  WHERE id = p_product_id AND organization_id = p_organization_id;

  IF v_product.id IS NULL THEN
    RAISE EXCEPTION 'الصنف غير موجود أو لا يتبع المؤسسة الحالية';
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

  SELECT COALESCE(SUM(quantity), 0) INTO v_current
  FROM public.stock_movements
  WHERE organization_id = p_organization_id
    AND warehouse_id = p_warehouse_id
    AND product_id = p_product_id;

  IF p_adjustment_type = 'SUB' AND v_current < v_base_quantity THEN
    RAISE EXCEPTION 'الكمية أكبر من الرصيد المتاح: % بوحدة الأساس', round(v_current, 3);
  END IF;

  v_movement_type := CASE WHEN p_adjustment_type = 'ADD' THEN 'ADJUSTMENT_ADD'::movement_type_enum ELSE 'ADJUSTMENT_SUB'::movement_type_enum END;
  v_signed_quantity := CASE WHEN p_adjustment_type = 'ADD' THEN v_base_quantity ELSE -v_base_quantity END;

  INSERT INTO public.stock_movements (
    organization_id, warehouse_id, product_id, movement_type, quantity,
    unit_cost_allocated, source_doc_type, source_doc_id, created_by
  ) VALUES (
    p_organization_id, p_warehouse_id, p_product_id, v_movement_type, v_signed_quantity,
    COALESCE(v_product.replacement_cost, 0), 'STOCK_ADJUSTMENT', p_product_id, auth.uid()
  )
  RETURNING id INTO v_movement_id;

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
    jsonb_build_object('warehouse_id', p_warehouse_id, 'product_id', p_product_id, 'balance_before', v_current),
    jsonb_build_object(
      'product_id', p_product_id, 'warehouse_id', p_warehouse_id,
      'adjustment_type', p_adjustment_type, 'entered_quantity', p_entered_quantity,
      'entered_unit_id', p_entered_unit_id, 'base_quantity', v_base_quantity,
      'balance_after', v_current + v_signed_quantity, 'reason', NULLIF(trim(COALESCE(p_reason, '')), '')
    )
  );

  RETURN jsonb_build_object(
    'success', true, 'movementId', v_movement_id,
    'baseQuantity', v_base_quantity, 'balanceBefore', v_current,
    'balanceAfter', v_current + v_signed_quantity
  );
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_adjust_stock_atomic(UUID, UUID, UUID, UUID, TEXT, NUMERIC, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_adjust_stock_atomic(UUID, UUID, UUID, UUID, TEXT, NUMERIC, TEXT) TO authenticated;

CREATE OR REPLACE FUNCTION public.rpc_transfer_stock_atomic(
  p_organization_id UUID,
  p_source_warehouse_id UUID,
  p_target_warehouse_id UUID,
  p_product_id UUID,
  p_entered_unit_id UUID,
  p_entered_quantity NUMERIC,
  p_reason TEXT
) RETURNS JSONB
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_profile RECORD;
  v_product RECORD;
  v_factor NUMERIC(18,6) := 1;
  v_base_quantity NUMERIC(15,3);
  v_source_before NUMERIC(15,3);
  v_target_before NUMERIC(15,3);
  v_doc_id UUID := gen_random_uuid();
  v_out_id UUID;
  v_in_id UUID;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'يجب تسجيل الدخول أولًا';
  END IF;
  SELECT * INTO v_profile FROM public.profiles WHERE id = auth.uid() AND is_active = true;
  IF v_profile.id IS NULL THEN RAISE EXCEPTION 'حساب الموظف غير موجود أو غير نشط'; END IF;
  IF v_profile.organization_id <> p_organization_id THEN RAISE EXCEPTION 'لا يمكن تنفيذ تحويل لمؤسسة أخرى'; END IF;
  IF NOT public.user_has_permission('inventory_transfer') THEN RAISE EXCEPTION 'ليس لديك صلاحية التحويل بين المخازن'; END IF;
  IF p_source_warehouse_id = p_target_warehouse_id THEN RAISE EXCEPTION 'لا يمكن التحويل لنفس المخزن المصدر'; END IF;
  IF p_entered_quantity IS NULL OR p_entered_quantity <= 0 THEN RAISE EXCEPTION 'الكمية يجب أن تكون أكبر من الصفر'; END IF;
  IF trim(COALESCE(p_reason, '')) = '' THEN RAISE EXCEPTION 'سبب التحويل مطلوب'; END IF;

  SELECT * INTO v_product FROM public.products WHERE id = p_product_id AND organization_id = p_organization_id;
  IF v_product.id IS NULL THEN RAISE EXCEPTION 'الصنف غير موجود أو لا يتبع المؤسسة الحالية'; END IF;

  IF p_entered_unit_id <> v_product.base_unit_id THEN
    SELECT c.multiplier INTO v_factor
    FROM public.product_unit_conversions c
    WHERE c.product_id = p_product_id AND c.from_unit_id = p_entered_unit_id
      AND c.to_unit_id = v_product.base_unit_id AND c.is_active = true
    ORDER BY c.version DESC, c.effective_from DESC LIMIT 1;

    IF v_factor IS NULL THEN
      SELECT 1 / c.multiplier INTO v_factor
      FROM public.product_unit_conversions c
      WHERE c.product_id = p_product_id AND c.from_unit_id = v_product.base_unit_id
        AND c.to_unit_id = p_entered_unit_id AND c.is_active = true AND c.multiplier > 0
      ORDER BY c.version DESC, c.effective_from DESC LIMIT 1;
    END IF;
    IF v_factor IS NULL OR v_factor <= 0 THEN RAISE EXCEPTION 'لا يوجد معامل تحويل ساري للصنف بين الوحدة المدخلة ووحدة الأساس'; END IF;
  END IF;

  v_base_quantity := round(p_entered_quantity * v_factor, 3);
  IF v_base_quantity <= 0 THEN RAISE EXCEPTION 'الكمية المحولة إلى وحدة الأساس يجب أن تكون أكبر من الصفر'; END IF;

  SELECT COALESCE(SUM(quantity), 0) INTO v_source_before
  FROM public.stock_movements
  WHERE organization_id = p_organization_id AND warehouse_id = p_source_warehouse_id AND product_id = p_product_id;

  SELECT COALESCE(SUM(quantity), 0) INTO v_target_before
  FROM public.stock_movements
  WHERE organization_id = p_organization_id AND warehouse_id = p_target_warehouse_id AND product_id = p_product_id;

  IF v_source_before < v_base_quantity THEN
    RAISE EXCEPTION 'الكمية أكبر من الرصيد المتاح في المخزن المصدر: % بوحدة الأساس', round(v_source_before, 3);
  END IF;

  INSERT INTO public.stock_movements (
    organization_id, warehouse_id, product_id, movement_type, quantity,
    unit_cost_allocated, source_doc_type, source_doc_id, created_by
  ) VALUES (
    p_organization_id, p_source_warehouse_id, p_product_id, 'TRANSFER_OUT', -v_base_quantity,
    COALESCE(v_product.replacement_cost, 0), 'STOCK_TRANSFER', v_doc_id, auth.uid()
  ) RETURNING id INTO v_out_id;

  INSERT INTO public.stock_movements (
    organization_id, warehouse_id, product_id, movement_type, quantity,
    unit_cost_allocated, source_doc_type, source_doc_id, created_by
  ) VALUES (
    p_organization_id, p_target_warehouse_id, p_product_id, 'TRANSFER_IN', v_base_quantity,
    COALESCE(v_product.replacement_cost, 0), 'STOCK_TRANSFER', v_doc_id, auth.uid()
  ) RETURNING id INTO v_in_id;

  INSERT INTO public.audit_logs (
    organization_id, user_id, action, entity_name, entity_id, old_values, new_values
  ) VALUES (
    p_organization_id, auth.uid(), 'TRANSFER_STOCK', 'stock_movements', v_out_id,
    jsonb_build_object(
      'product_id', p_product_id, 'warehouse_from', p_source_warehouse_id,
      'warehouse_to', p_target_warehouse_id, 'entered_quantity', p_entered_quantity,
      'entered_unit_id', p_entered_unit_id, 'base_quantity', v_base_quantity,
      'source_balance_before', v_source_before, 'target_balance_before', v_target_before,
      'reason', trim(p_reason)
    ),
    jsonb_build_object(
      'source_balance_after', v_source_before - v_base_quantity,
      'target_balance_after', v_target_before + v_base_quantity,
      'transfer_document_id', v_doc_id, 'transfer_out_movement_id', v_out_id,
      'transfer_in_movement_id', v_in_id
    )
  );

  RETURN jsonb_build_object(
    'success', true, 'transferDocumentId', v_doc_id,
    'baseQuantity', v_base_quantity, 'sourceBalanceAfter', v_source_before - v_base_quantity,
    'targetBalanceAfter', v_target_before + v_base_quantity
  );
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_transfer_stock_atomic(UUID, UUID, UUID, UUID, UUID, NUMERIC, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_transfer_stock_atomic(UUID, UUID, UUID, UUID, UUID, NUMERIC, TEXT) TO authenticated;

-- Round 18: keep sales-return stock movements in the product base unit.
CREATE OR REPLACE FUNCTION public.trg_convert_sales_return_movement()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_factor NUMERIC(18,6);
BEGIN
  IF NEW.movement_type = 'SALES_RETURN'::movement_type_enum THEN
    SELECT sil.conversion_factor INTO v_factor
    FROM public.sales_return_lines srl
    JOIN public.sales_invoice_lines sil ON sil.id = srl.original_line_id
    WHERE srl.sales_return_id = NEW.source_doc_id
      AND srl.product_id = NEW.product_id
    LIMIT 1;

    IF v_factor IS NULL OR v_factor <= 0 THEN
      RAISE EXCEPTION 'لا يوجد معامل تحويل ساري لبند مرتجع المبيعات';
    END IF;

    NEW.quantity := round(NEW.quantity * v_factor, 3);
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_convert_sales_return_movement ON public.stock_movements;
CREATE TRIGGER trg_convert_sales_return_movement
BEFORE INSERT ON public.stock_movements
FOR EACH ROW EXECUTE FUNCTION public.trg_convert_sales_return_movement();

-- Convert newly-created undamaged sales-return cost layers immediately after insert.
-- The temporal guard prevents later manual adjustments from being rewritten.
CREATE OR REPLACE FUNCTION public.trg_convert_sales_return_cost_layer()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_factor NUMERIC(18,6);
BEGIN
  IF NEW.goods_receipt_line_id IS NULL THEN
    SELECT sil.conversion_factor INTO v_factor
    FROM public.sales_return_lines srl
    JOIN public.sales_returns sr ON sr.id = srl.sales_return_id
    JOIN public.sales_invoice_lines sil ON sil.id = srl.original_line_id
    WHERE srl.product_id = NEW.product_id
      AND srl.target_warehouse_id = NEW.warehouse_id
      AND srl.is_damaged = false
      AND srl.returned_quantity = NEW.initial_qty
      AND sr.created_at >= now() - interval '2 minutes'
    ORDER BY sr.created_at DESC
    LIMIT 1;

    IF v_factor IS NOT NULL AND v_factor <> 1 THEN
      NEW.initial_qty := round(NEW.initial_qty * v_factor, 3);
      NEW.remaining_qty := round(NEW.remaining_qty * v_factor, 3);
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_convert_sales_return_cost_layer ON public.inventory_cost_layers;
CREATE TRIGGER trg_convert_sales_return_cost_layer
BEFORE INSERT ON public.inventory_cost_layers
FOR EACH ROW EXECUTE FUNCTION public.trg_convert_sales_return_cost_layer();

-- Append exact correction movements for existing sales returns; never update append-only rows.
DO $$
DECLARE
  v_return RECORD;
  v_desired NUMERIC(15,3);
  v_current NUMERIC(15,3);
  v_difference NUMERIC(15,3);
BEGIN
  DROP TRIGGER IF EXISTS trg_convert_sales_return_movement ON public.stock_movements;

  FOR v_return IN
    SELECT sr.organization_id, sr.id AS return_id, sr.approved_by,
           srl.target_warehouse_id, srl.product_id, srl.historical_unit_cost,
           round(srl.returned_quantity * sil.conversion_factor, 3) AS desired_quantity
    FROM public.sales_returns sr
    JOIN public.sales_return_lines srl ON srl.sales_return_id = sr.id
    JOIN public.sales_invoice_lines sil ON sil.id = srl.original_line_id
  LOOP
    v_desired := v_return.desired_quantity;
    SELECT COALESCE(SUM(sm.quantity), 0) INTO v_current
    FROM public.stock_movements sm
    WHERE sm.source_doc_id = v_return.return_id
      AND sm.product_id = v_return.product_id;
    v_difference := round(v_desired - v_current, 3);

    IF v_difference <> 0 THEN
      INSERT INTO public.stock_movements (
        organization_id, warehouse_id, product_id, movement_type, quantity,
        unit_cost_allocated, source_doc_type, source_doc_id, created_by
      ) VALUES (
        v_return.organization_id, v_return.target_warehouse_id, v_return.product_id,
        'SALES_RETURN'::movement_type_enum, v_difference,
        COALESCE(v_return.historical_unit_cost, 0), 'SALES_RETURN_CORRECTION',
        v_return.return_id, v_return.approved_by
      );
    END IF;
  END LOOP;

  CREATE TRIGGER trg_convert_sales_return_movement
  BEFORE INSERT ON public.stock_movements
  FOR EACH ROW EXECUTE FUNCTION public.trg_convert_sales_return_movement();
END;
$$;

-- Recompute existing undamaged sales-return cost layers without changing documents.
UPDATE public.inventory_cost_layers cl
SET initial_qty = round(srl.returned_quantity * sil.conversion_factor, 3),
    remaining_qty = CASE
      WHEN cl.remaining_qty > 0 THEN round(srl.returned_quantity * sil.conversion_factor, 3)
      ELSE 0
    END
FROM public.sales_return_lines srl
JOIN public.sales_invoice_lines sil ON sil.id = srl.original_line_id
WHERE cl.goods_receipt_line_id IS NULL
  AND cl.product_id = srl.product_id
  AND cl.warehouse_id = srl.target_warehouse_id
  AND srl.is_damaged = false
  AND cl.initial_qty = srl.returned_quantity;

-- Persisted report snapshots for bookmark/refesh-safe print URLs.
CREATE TABLE IF NOT EXISTS public.report_documents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  request_id UUID NOT NULL,
  report_document JSONB NOT NULL,
  created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL DEFAULT now() + interval '7 days',
  CONSTRAINT uq_report_document_request UNIQUE (organization_id, request_id)
);

ALTER TABLE public.report_documents ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS report_documents_org_read ON public.report_documents;
CREATE POLICY report_documents_org_read ON public.report_documents
FOR SELECT TO authenticated
USING (
  organization_id = (SELECT organization_id FROM public.profiles WHERE id = auth.uid())
);

DROP POLICY IF EXISTS report_documents_org_write ON public.report_documents;
CREATE POLICY report_documents_org_write ON public.report_documents
FOR INSERT TO authenticated
WITH CHECK (
  organization_id = (SELECT organization_id FROM public.profiles WHERE id = auth.uid())
);
