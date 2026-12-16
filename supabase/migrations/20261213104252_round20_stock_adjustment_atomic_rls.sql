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
SECURITY DEFINER
SET search_path = public, pg_temp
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
	IF p_adjustment_type IS NULL OR p_adjustment_type NOT IN ('ADD', 'SUB') THEN
		RAISE EXCEPTION 'نوع تسوية المخزون غير معروف';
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
