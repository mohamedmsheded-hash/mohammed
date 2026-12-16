ALTER TABLE public.sales_returns
	ADD COLUMN IF NOT EXISTS status VARCHAR(10) NOT NULL DEFAULT 'APPROVED',
	ADD COLUMN IF NOT EXISTS voided_at TIMESTAMPTZ,
	ADD COLUMN IF NOT EXISTS void_reason TEXT,
	ADD COLUMN IF NOT EXISTS reversed_by UUID REFERENCES public.profiles(id) ON DELETE RESTRICT;

ALTER TABLE public.sales_return_lines
	ADD COLUMN IF NOT EXISTS restored_cost_layer_id UUID REFERENCES public.inventory_cost_layers(id) ON DELETE RESTRICT,
	ADD COLUMN IF NOT EXISTS reversal_of_line_id UUID REFERENCES public.sales_return_lines(id) ON DELETE RESTRICT;

ALTER TABLE public.sales_return_lines
	DROP CONSTRAINT IF EXISTS sales_return_lines_returned_quantity_check;

ALTER TABLE public.sales_return_lines
	ADD CONSTRAINT sales_return_lines_quantity_reversal_valid
	CHECK (
		(reversal_of_line_id IS NULL AND returned_quantity > 0)
		OR (reversal_of_line_id IS NOT NULL AND returned_quantity < 0)
	);

CREATE UNIQUE INDEX IF NOT EXISTS uq_sales_return_lines_restored_cost_layer
	ON public.sales_return_lines (restored_cost_layer_id)
	WHERE restored_cost_layer_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_sales_return_lines_reversal_of
	ON public.sales_return_lines (reversal_of_line_id)
	WHERE reversal_of_line_id IS NOT NULL;

DO $$
BEGIN
	IF NOT EXISTS (
		SELECT 1 FROM pg_constraint
		WHERE conrelid = 'public.sales_returns'::regclass
		  AND conname = 'sales_returns_status_valid'
	) THEN
		ALTER TABLE public.sales_returns
			ADD CONSTRAINT sales_returns_status_valid
			CHECK (status IN ('APPROVED', 'VOIDED'));
	END IF;
END;
$$;

WITH line_groups AS (
	SELECT DISTINCT
		sales_return.id AS return_id,
		sales_return.organization_id,
		sales_return.created_at,
		return_line.product_id,
		return_line.target_warehouse_id AS warehouse_id,
		return_line.returned_quantity,
		return_line.historical_unit_cost
	FROM public.sales_returns AS sales_return
	JOIN public.sales_return_lines AS return_line
	  ON return_line.sales_return_id = sales_return.id
	WHERE NOT return_line.is_damaged
	  AND return_line.reversal_of_line_id IS NULL
	  AND return_line.restored_cost_layer_id IS NULL
),
ranked_lines AS (
	SELECT
		return_line.id AS line_id,
		sales_return.id AS return_id,
		return_line.product_id,
		return_line.target_warehouse_id AS warehouse_id,
		return_line.returned_quantity,
		return_line.historical_unit_cost,
		ROW_NUMBER() OVER (
			PARTITION BY sales_return.id, return_line.product_id, return_line.target_warehouse_id,
						 return_line.returned_quantity, return_line.historical_unit_cost
			ORDER BY return_line.id
		) AS ordinal
	FROM public.sales_returns AS sales_return
	JOIN public.sales_return_lines AS return_line
	  ON return_line.sales_return_id = sales_return.id
	WHERE NOT return_line.is_damaged
	  AND return_line.reversal_of_line_id IS NULL
	  AND return_line.restored_cost_layer_id IS NULL
),
ranked_layers AS (
	SELECT
		line_group.return_id,
		line_group.product_id,
		line_group.warehouse_id,
		line_group.returned_quantity,
		line_group.historical_unit_cost,
		cost_layer.id AS layer_id,
		ROW_NUMBER() OVER (
			PARTITION BY line_group.return_id, line_group.product_id, line_group.warehouse_id,
						 line_group.returned_quantity, line_group.historical_unit_cost
			ORDER BY cost_layer.id
		) AS ordinal,
		COUNT(*) OVER (PARTITION BY cost_layer.id) AS return_match_count
	FROM line_groups AS line_group
	JOIN public.inventory_cost_layers AS cost_layer
	  ON cost_layer.organization_id = line_group.organization_id
	 AND cost_layer.product_id = line_group.product_id
	 AND cost_layer.warehouse_id = line_group.warehouse_id
	 AND cost_layer.initial_qty = line_group.returned_quantity
	 AND cost_layer.total_unit_cost = line_group.historical_unit_cost
	 AND cost_layer.received_at = line_group.created_at
),
assignments AS (
	SELECT ranked_lines.line_id, ranked_layers.layer_id
	FROM ranked_lines
	JOIN ranked_layers
	  ON ranked_layers.return_id = ranked_lines.return_id
	 AND ranked_layers.product_id = ranked_lines.product_id
	 AND ranked_layers.warehouse_id = ranked_lines.warehouse_id
	 AND ranked_layers.returned_quantity = ranked_lines.returned_quantity
	 AND ranked_layers.historical_unit_cost = ranked_lines.historical_unit_cost
	 AND ranked_layers.ordinal = ranked_lines.ordinal
	WHERE ranked_layers.return_match_count = 1
)
UPDATE public.sales_return_lines AS return_line
SET restored_cost_layer_id = assignments.layer_id
FROM assignments
WHERE return_line.id = assignments.line_id;

CREATE OR REPLACE FUNCTION public.rpc_process_sales_return(
	p_original_invoice_id UUID,
	p_return_date DATE,
	p_reason TEXT,
	p_refund_method VARCHAR,
	p_cashbox_id UUID,
	p_approved_by UUID,
	p_lines JSONB
) RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
	v_profile_org_id UUID;
	v_invoice_org_id UUID;
	v_role_code VARCHAR;
	v_result JSONB;
	v_return_id UUID;
	v_started_at TIMESTAMPTZ := transaction_timestamp();
BEGIN
	IF auth.uid() IS NULL OR p_approved_by IS DISTINCT FROM auth.uid() THEN
		RAISE EXCEPTION 'يجب تسجيل الدخول بحساب الموظف المعتمد';
	END IF;

	SELECT organization_id, role_code
	INTO v_profile_org_id, v_role_code
	FROM public.profiles
	WHERE id = auth.uid() AND is_active = true;

	IF v_profile_org_id IS NULL THEN
		RAISE EXCEPTION 'حساب الموظف غير موجود أو غير نشط';
	END IF;

	IF v_role_code <> 'ADMIN'
	   AND NOT public.user_has_permission('sales_return_approve') THEN
		RAISE EXCEPTION 'ليس لديك صلاحية اعتماد مرتجعات المبيعات';
	END IF;

	IF p_refund_method NOT IN ('CASH', 'CREDIT')
	   OR jsonb_typeof(p_lines) IS DISTINCT FROM 'array'
	   OR jsonb_array_length(p_lines) = 0 THEN
		RAISE EXCEPTION 'بيانات المرتجع غير صالحة';
	END IF;

	SELECT organization_id INTO v_invoice_org_id
	FROM public.sales_invoices
	WHERE id = p_original_invoice_id;

	IF v_invoice_org_id IS NULL OR v_invoice_org_id <> v_profile_org_id THEN
		RAISE EXCEPTION 'الفاتورة الأصلية لا تتبع المؤسسة الحالية';
	END IF;

	IF p_refund_method = 'CASH' AND (
		p_cashbox_id IS NULL OR NOT EXISTS (
			SELECT 1 FROM public.cashboxes
			WHERE id = p_cashbox_id AND organization_id = v_profile_org_id
		)
	) THEN
		RAISE EXCEPTION 'الخزينة لا تتبع المؤسسة الحالية';
	END IF;

	v_result := public.rpc_process_sales_return_core(
		p_original_invoice_id, p_return_date, p_reason, p_refund_method,
		p_cashbox_id, p_approved_by, p_lines
	);
	v_return_id := (v_result->>'return_id')::UUID;

	UPDATE public.sales_returns
	SET refund_method = p_refund_method,
		cashbox_id = CASE WHEN p_refund_method = 'CASH' THEN p_cashbox_id ELSE NULL END
	WHERE id = v_return_id;

	IF NOT FOUND THEN
		RAISE EXCEPTION 'تعذر حفظ طريقة تسوية المرتجع';
	END IF;

	WITH line_targets AS (
		SELECT
			id,
			product_id,
			target_warehouse_id,
			returned_quantity,
			historical_unit_cost,
			ROW_NUMBER() OVER (
				PARTITION BY product_id, target_warehouse_id, returned_quantity, historical_unit_cost
				ORDER BY id
			) AS ordinal
		FROM public.sales_return_lines
		WHERE sales_return_id = v_return_id
		  AND reversal_of_line_id IS NULL
		  AND NOT is_damaged
	),
	layer_targets AS (
		SELECT
			cost_layer.id,
			cost_layer.product_id,
			cost_layer.warehouse_id,
			cost_layer.initial_qty,
			cost_layer.total_unit_cost,
			ROW_NUMBER() OVER (
				PARTITION BY cost_layer.product_id, cost_layer.warehouse_id,
							 cost_layer.initial_qty, cost_layer.total_unit_cost
				ORDER BY cost_layer.id
			) AS ordinal
		FROM public.inventory_cost_layers AS cost_layer
		WHERE cost_layer.organization_id = v_profile_org_id
		  AND cost_layer.received_at = v_started_at
		  AND NOT EXISTS (
			  SELECT 1
			  FROM public.sales_return_lines AS linked_line
			  WHERE linked_line.restored_cost_layer_id = cost_layer.id
		  )
		  AND EXISTS (
			  SELECT 1 FROM line_targets
			  WHERE line_targets.product_id = cost_layer.product_id
				AND line_targets.target_warehouse_id = cost_layer.warehouse_id
				AND line_targets.returned_quantity = cost_layer.initial_qty
				AND line_targets.historical_unit_cost = cost_layer.total_unit_cost
		  )
	)
	UPDATE public.sales_return_lines AS return_line
	SET restored_cost_layer_id = layer_targets.id
	FROM line_targets
	JOIN layer_targets
	  ON layer_targets.product_id = line_targets.product_id
	 AND layer_targets.warehouse_id = line_targets.target_warehouse_id
	 AND layer_targets.initial_qty = line_targets.returned_quantity
	 AND layer_targets.total_unit_cost = line_targets.historical_unit_cost
	 AND layer_targets.ordinal = line_targets.ordinal
	WHERE return_line.id = line_targets.id;

	IF EXISTS (
		SELECT 1
		FROM public.sales_return_lines
		WHERE sales_return_id = v_return_id
		  AND reversal_of_line_id IS NULL
		  AND NOT is_damaged
		  AND restored_cost_layer_id IS NULL
	) THEN
		RAISE EXCEPTION 'تعذر ربط المرتجع بطبقة التكلفة التاريخية';
	END IF;

	RETURN v_result;
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_process_sales_return(UUID, DATE, TEXT, VARCHAR, UUID, UUID, JSONB)
	FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_process_sales_return(UUID, DATE, TEXT, VARCHAR, UUID, UUID, JSONB)
	TO authenticated;

CREATE OR REPLACE FUNCTION public.rpc_void_sales_return(
	p_return_id UUID,
	p_reason TEXT
) RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
	v_profile_org_id UUID;
	v_role_code VARCHAR;
	v_invoice_id UUID;
	v_customer_id UUID;
	v_return public.sales_returns%ROWTYPE;
	v_line public.sales_return_lines%ROWTYPE;
	v_cash_movement_count INTEGER;
	v_cash_movement_total NUMERIC(15,2);
BEGIN
	IF auth.uid() IS NULL THEN
		RAISE EXCEPTION 'يجب تسجيل الدخول لإلغاء المرتجع';
	END IF;

	IF p_reason IS NULL OR char_length(btrim(p_reason)) < 3 THEN
		RAISE EXCEPTION 'سبب إلغاء المرتجع مطلوب بالتفصيل للتدقيق';
	END IF;

	SELECT organization_id, role_code
	INTO v_profile_org_id, v_role_code
	FROM public.profiles
	WHERE id = auth.uid() AND is_active = true;

	IF v_profile_org_id IS NULL THEN
		RAISE EXCEPTION 'حساب الموظف غير موجود أو غير نشط';
	END IF;

	IF v_role_code <> 'ADMIN'
	   AND NOT public.user_has_permission('sales_return_approve') THEN
		RAISE EXCEPTION 'ليس لديك صلاحية إلغاء مرتجعات المبيعات';
	END IF;

	SELECT original_invoice_id INTO v_invoice_id
	FROM public.sales_returns
	WHERE id = p_return_id AND organization_id = v_profile_org_id;

	IF NOT FOUND THEN
		RAISE EXCEPTION 'إذن المرتجع غير موجود بالمؤسسة الحالية';
	END IF;

	PERFORM 1
	FROM public.sales_invoices
	WHERE id = v_invoice_id AND organization_id = v_profile_org_id
	FOR UPDATE;

	IF NOT FOUND THEN
		RAISE EXCEPTION 'الفاتورة الأصلية للمرتجع غير موجودة';
	END IF;

	SELECT * INTO v_return
	FROM public.sales_returns
	WHERE id = p_return_id AND organization_id = v_profile_org_id
	FOR UPDATE;

	IF NOT FOUND THEN
		RAISE EXCEPTION 'إذن المرتجع غير موجود بالمؤسسة الحالية';
	END IF;

	IF v_return.status <> 'APPROVED' THEN
		RAISE EXCEPTION 'تم إلغاء إذن المرتجع من قبل';
	END IF;

	SELECT customer_id INTO v_customer_id
	FROM public.sales_invoices
	WHERE id = v_invoice_id;

	FOR v_line IN
		SELECT *
		FROM public.sales_return_lines
		WHERE sales_return_id = p_return_id
		  AND reversal_of_line_id IS NULL
		ORDER BY id
		FOR UPDATE
	LOOP
		IF NOT v_line.is_damaged THEN
			IF v_line.restored_cost_layer_id IS NULL THEN
				RAISE EXCEPTION 'لا يمكن إلغاء المرتجع لعدم توفر رابط طبقة التكلفة التاريخية';
			END IF;

			UPDATE public.inventory_cost_layers
			SET remaining_qty = remaining_qty - v_line.returned_quantity,
				is_exhausted = (remaining_qty - v_line.returned_quantity <= 0)
			WHERE id = v_line.restored_cost_layer_id
			  AND organization_id = v_profile_org_id
			  AND remaining_qty = initial_qty
			  AND remaining_qty >= v_line.returned_quantity;

			IF NOT FOUND THEN
				RAISE EXCEPTION 'لا يمكن إلغاء المرتجع بعد استخدام كمية من طبقته التاريخية';
			END IF;
		END IF;

		INSERT INTO public.sales_return_lines (
			sales_return_id,
			original_line_id,
			product_id,
			returned_quantity,
			unit_id,
			is_damaged,
			target_warehouse_id,
			historical_unit_cost,
			total_refund,
			reversal_of_line_id
		) VALUES (
			p_return_id,
			v_line.original_line_id,
			v_line.product_id,
			-v_line.returned_quantity,
			v_line.unit_id,
			v_line.is_damaged,
			v_line.target_warehouse_id,
			v_line.historical_unit_cost,
			-v_line.total_refund,
			v_line.id
		);

		INSERT INTO public.stock_movements (
			organization_id,
			warehouse_id,
			product_id,
			movement_type,
			quantity,
			unit_cost_allocated,
			source_doc_type,
			source_doc_id,
			created_by
		) VALUES (
			v_profile_org_id,
			v_line.target_warehouse_id,
			v_line.product_id,
			'ADJUSTMENT_SUB',
			-v_line.returned_quantity,
			v_line.historical_unit_cost,
			'SALES_RETURN_VOID',
			p_return_id,
			auth.uid()
		);
	END LOOP;

	IF v_return.refund_method = 'CASH' THEN
		IF v_return.cashbox_id IS NULL THEN
			RAISE EXCEPTION 'لا توجد خزينة مرتبطة برد المرتجع النقدي';
		END IF;

		SELECT count(*), COALESCE(sum(amount), 0)
		INTO v_cash_movement_count, v_cash_movement_total
		FROM public.cash_movements
		WHERE organization_id = v_profile_org_id
		  AND cashbox_id = v_return.cashbox_id
		  AND source_doc_type = 'SALES_RETURN'
		  AND source_doc_id = p_return_id
		  AND movement_type = 'PAYMENT';

		IF v_cash_movement_count <> 1 OR v_cash_movement_total <> v_return.total_refund_amount THEN
			RAISE EXCEPTION 'تعذر مطابقة حركة صرف المرتجع الأصلية';
		END IF;

		INSERT INTO public.cash_movements (
			organization_id,
			cashbox_id,
			movement_type,
			amount,
			source_doc_type,
			source_doc_id,
			notes,
			created_by
		) VALUES (
			v_profile_org_id,
			v_return.cashbox_id,
			'RECEIPT',
			v_return.total_refund_amount,
			'SALES_RETURN_VOID',
			p_return_id,
			'عكس صرف المرتجع رقم ' || v_return.return_number || ' بسبب: ' || btrim(p_reason),
			auth.uid()
		);

		UPDATE public.cashboxes
		SET current_balance = current_balance + v_return.total_refund_amount
		WHERE id = v_return.cashbox_id AND organization_id = v_profile_org_id;

		IF NOT FOUND THEN
			RAISE EXCEPTION 'تعذر تحديث رصيد الخزينة';
		END IF;
	ELSIF v_customer_id IS NOT NULL THEN
		UPDATE public.customers
		SET current_balance = current_balance + v_return.total_refund_amount,
			updated_at = now()
		WHERE id = v_customer_id AND organization_id = v_profile_org_id;

		IF NOT FOUND THEN
			RAISE EXCEPTION 'تعذر تحديث رصيد العميل';
		END IF;
	END IF;

	UPDATE public.sales_returns
	SET status = 'VOIDED',
		voided_at = now(),
		void_reason = btrim(p_reason),
		reversed_by = auth.uid()
	WHERE id = p_return_id AND organization_id = v_profile_org_id;

	INSERT INTO public.audit_logs (
		organization_id,
		user_id,
		action,
		entity_name,
		entity_id,
		old_values,
		new_values
	) VALUES (
		v_profile_org_id,
		auth.uid(),
		'SALES_RETURN_VOID',
		'sales_returns',
		p_return_id,
		jsonb_build_object('status', 'APPROVED', 'total_refund_amount', v_return.total_refund_amount),
		jsonb_build_object(
			'status', 'VOIDED',
			'return_number', v_return.return_number,
			'reason', btrim(p_reason),
			'total_refund_amount', v_return.total_refund_amount
		)
	);

	RETURN jsonb_build_object(
		'success', true,
		'return_id', p_return_id,
		'return_number', v_return.return_number,
		'status', 'VOIDED',
		'reason', btrim(p_reason)
	);
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_void_sales_return(UUID, TEXT)
	FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_void_sales_return(UUID, TEXT)
	TO authenticated;
