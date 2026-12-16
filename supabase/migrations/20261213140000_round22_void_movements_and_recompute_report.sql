-- Round 22: voided sales returns must never affect stock movements or balances,
-- and recomputation must report a stable before/after result.

BEGIN;

-- Prevent future void reversals from creating stock ledger rows.
CREATE OR REPLACE FUNCTION public.trg_reject_void_stock_movement()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
BEGIN
	IF NEW.source_doc_type = 'SALES_RETURN_VOID' THEN
		RAISE EXCEPTION 'voided sales returns must not create stock movements';
	END IF;
	RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_reject_void_stock_movement ON public.stock_movements;
CREATE TRIGGER trg_reject_void_stock_movement
BEFORE INSERT ON public.stock_movements
FOR EACH ROW EXECUTE FUNCTION public.trg_reject_void_stock_movement();

REVOKE ALL ON FUNCTION public.trg_reject_void_stock_movement() FROM PUBLIC, anon, authenticated;

-- Voiding is append-only in the sales ledger, but must never append a stock movement.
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
		RAISE EXCEPTION 'سبب إلغاء المرتجع مطلوب بالتدقيق';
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
		WHERE id = v_customer_id;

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

-- Idempotent recomputation with an explicit before/after report.
CREATE OR REPLACE FUNCTION public.rpc_reconcile_sales_return_movements()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
	v_profile RECORD;
	v_movement_count_before INTEGER;
	v_movement_count_after INTEGER;
	v_changed_scopes INTEGER := 0;
	v_changes JSONB := '[]'::jsonb;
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
	IF v_profile.role_code <> 'ADMIN' THEN
		RAISE EXCEPTION 'إعادة احتساب أرصدة المخزون متاحة لمسؤول النظام فقط';
	END IF;

	SELECT count(*) INTO v_movement_count_before
	FROM public.stock_movements
	WHERE organization_id = v_profile.organization_id;

	CREATE TEMP TABLE round22_old_balances ON COMMIT DROP AS
	SELECT organization_id, warehouse_id, product_id, balance
	FROM public.stock_balances
	WHERE organization_id = v_profile.organization_id;

	CREATE TEMP TABLE round22_desired_balances ON COMMIT DROP AS
	WITH scopes AS (
		SELECT organization_id, warehouse_id, product_id
		FROM public.stock_movements
		WHERE organization_id = v_profile.organization_id
		UNION
		SELECT sr.organization_id, srl.target_warehouse_id, srl.product_id
		FROM public.sales_returns sr
		JOIN public.sales_return_lines srl ON srl.sales_return_id = sr.id
		WHERE sr.organization_id = v_profile.organization_id
			AND sr.status = 'APPROVED'
		UNION
		SELECT organization_id, warehouse_id, product_id
		FROM public.stock_balances
		WHERE organization_id = v_profile.organization_id
	), movement_balances AS (
		SELECT organization_id, warehouse_id, product_id, SUM(quantity) AS balance
		FROM public.stock_movements
		WHERE organization_id = v_profile.organization_id
			AND source_doc_type NOT IN (
				'SALES_RETURN', 'SALES_RETURN_CORRECTION', 'SALES_RETURN_VOID',
				'STOCK_RECONCILIATION', 'STOCK_RECONCILIATION_REVERSAL', 'LOAD_TEST'
			)
			AND NOT (source_doc_type = 'SALES_RETURN_VOID')
		GROUP BY organization_id, warehouse_id, product_id
	), approved_returns AS (
		SELECT sr.organization_id, srl.target_warehouse_id AS warehouse_id, srl.product_id,
				SUM(srl.returned_quantity * sil.conversion_factor) AS balance
		FROM public.sales_returns sr
		JOIN public.sales_return_lines srl ON srl.sales_return_id = sr.id
		JOIN public.sales_invoice_lines sil ON sil.id = srl.original_line_id
		WHERE sr.organization_id = v_profile.organization_id
			AND sr.status = 'APPROVED'
		GROUP BY sr.organization_id, srl.target_warehouse_id, srl.product_id
	)
	SELECT scopes.organization_id, scopes.warehouse_id, scopes.product_id,
			round(COALESCE(movement_balances.balance, 0) + COALESCE(approved_returns.balance, 0), 3) AS balance
	FROM scopes
	LEFT JOIN movement_balances USING (organization_id, warehouse_id, product_id)
	LEFT JOIN approved_returns
		ON approved_returns.organization_id = scopes.organization_id
	 AND approved_returns.warehouse_id = scopes.warehouse_id
	 AND approved_returns.product_id = scopes.product_id;

	INSERT INTO public.stock_balances (organization_id, warehouse_id, product_id, balance)
	SELECT organization_id, warehouse_id, product_id, balance
	FROM round22_desired_balances
	ON CONFLICT (organization_id, warehouse_id, product_id)
	DO UPDATE SET balance = EXCLUDED.balance
	WHERE public.stock_balances.balance IS DISTINCT FROM EXCLUDED.balance;

	SELECT jsonb_agg(jsonb_build_object(
		'warehouse_id', desired.warehouse_id,
		'product_id', desired.product_id,
		'old_value', COALESCE(old.balance, 0),
		'new_value', desired.balance
	) ORDER BY desired.warehouse_id, desired.product_id)
	INTO v_changes
	FROM round22_desired_balances desired
	LEFT JOIN round22_old_balances old
		ON old.organization_id = desired.organization_id
	 AND old.warehouse_id = desired.warehouse_id
	 AND old.product_id = desired.product_id
	WHERE old.balance IS DISTINCT FROM desired.balance;

	v_changes := COALESCE(v_changes, '[]'::jsonb);
	SELECT count(*) INTO v_changed_scopes
	FROM jsonb_array_elements(v_changes);

	SELECT count(*) INTO v_movement_count_after
	FROM public.stock_movements
	WHERE organization_id = v_profile.organization_id;

	RETURN jsonb_build_object(
		'success', true,
		'movement_count_before', v_movement_count_before,
		'movement_count_after', v_movement_count_after,
		'movement_rows_appended', v_movement_count_after - v_movement_count_before,
		'balance_changes', v_changes,
		'changed_scopes', v_changed_scopes,
		'updated_scopes', v_changed_scopes
	);
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_reconcile_sales_return_movements() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_reconcile_sales_return_movements() TO authenticated;

NOTIFY pgrst, 'reload schema';

COMMIT;
