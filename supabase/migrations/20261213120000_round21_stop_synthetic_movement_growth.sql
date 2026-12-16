-- Round 21: remove synthetic load-test ledger rows and make recomputation projection-only.

BEGIN;

-- Synthetic LOAD_TEST rows remain immutable in the append-only ledger.
-- They are excluded from projection and recomputation instead of deleted.

CREATE OR REPLACE FUNCTION public.trg_sync_stock_balance()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
	IF NEW.source_doc_type IN (
		'SALES_RETURN', 'SALES_RETURN_CORRECTION', 'SALES_RETURN_VOID',
		'STOCK_RECONCILIATION', 'STOCK_RECONCILIATION_REVERSAL', 'LOAD_TEST'
	) THEN
		RETURN NEW;
	END IF;

	INSERT INTO public.stock_balances (organization_id, warehouse_id, product_id, balance)
	VALUES (NEW.organization_id, NEW.warehouse_id, NEW.product_id, NEW.quantity)
	ON CONFLICT (organization_id, warehouse_id, product_id)
	DO UPDATE SET balance = public.stock_balances.balance + EXCLUDED.balance;

	RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.trg_sync_stock_balance() FROM PUBLIC, anon, authenticated;

WITH scopes AS (
	SELECT organization_id, warehouse_id, product_id
	FROM public.stock_movements
	UNION
	SELECT sr.organization_id, srl.target_warehouse_id, srl.product_id
	FROM public.sales_returns sr
	JOIN public.sales_return_lines srl ON srl.sales_return_id = sr.id
	WHERE sr.status = 'APPROVED'
), movement_balances AS (
	SELECT organization_id, warehouse_id, product_id, SUM(quantity) AS balance
	FROM public.stock_movements
	WHERE source_doc_type NOT IN (
		'SALES_RETURN', 'SALES_RETURN_CORRECTION', 'SALES_RETURN_VOID',
		'STOCK_RECONCILIATION', 'STOCK_RECONCILIATION_REVERSAL', 'LOAD_TEST'
	)
	GROUP BY organization_id, warehouse_id, product_id
), approved_returns AS (
	SELECT sr.organization_id, srl.target_warehouse_id AS warehouse_id, srl.product_id,
			SUM(srl.returned_quantity * sil.conversion_factor) AS balance
	FROM public.sales_returns sr
	JOIN public.sales_return_lines srl ON srl.sales_return_id = sr.id
	JOIN public.sales_invoice_lines sil ON sil.id = srl.original_line_id
	WHERE sr.status = 'APPROVED'
	GROUP BY sr.organization_id, srl.target_warehouse_id, srl.product_id
)
INSERT INTO public.stock_balances (organization_id, warehouse_id, product_id, balance)
SELECT scopes.organization_id, scopes.warehouse_id, scopes.product_id,
			round(COALESCE(movement_balances.balance, 0) + COALESCE(approved_returns.balance, 0), 3)
FROM scopes
LEFT JOIN movement_balances USING (organization_id, warehouse_id, product_id)
LEFT JOIN approved_returns
	ON approved_returns.organization_id = scopes.organization_id
 AND approved_returns.warehouse_id = scopes.warehouse_id
 AND approved_returns.product_id = scopes.product_id
ON CONFLICT (organization_id, warehouse_id, product_id)
DO UPDATE SET balance = EXCLUDED.balance
WHERE public.stock_balances.balance IS DISTINCT FROM EXCLUDED.balance;

CREATE OR REPLACE FUNCTION public.rpc_reconcile_sales_return_movements()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
	v_profile RECORD;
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
	), movement_balances AS (
		SELECT organization_id, warehouse_id, product_id, SUM(quantity) AS balance
		FROM public.stock_movements
		WHERE organization_id = v_profile.organization_id
			AND source_doc_type NOT IN (
				'SALES_RETURN', 'SALES_RETURN_CORRECTION', 'SALES_RETURN_VOID',
				'STOCK_RECONCILIATION', 'STOCK_RECONCILIATION_REVERSAL', 'LOAD_TEST'
			)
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
	INSERT INTO public.stock_balances (organization_id, warehouse_id, product_id, balance)
	SELECT scopes.organization_id, scopes.warehouse_id, scopes.product_id,
				round(COALESCE(movement_balances.balance, 0) + COALESCE(approved_returns.balance, 0), 3)
	FROM scopes
	LEFT JOIN movement_balances USING (organization_id, warehouse_id, product_id)
	LEFT JOIN approved_returns
		ON approved_returns.organization_id = scopes.organization_id
	 AND approved_returns.warehouse_id = scopes.warehouse_id
	 AND approved_returns.product_id = scopes.product_id
	ON CONFLICT (organization_id, warehouse_id, product_id)
	DO UPDATE SET balance = EXCLUDED.balance
	WHERE public.stock_balances.balance IS DISTINCT FROM EXCLUDED.balance;

	GET DIAGNOSTICS v_count = ROW_COUNT;
	RETURN jsonb_build_object(
		'success', true,
		'updated_scopes', v_count,
		'movement_rows_appended', 0
	);
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_reconcile_sales_return_movements() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_reconcile_sales_return_movements() TO authenticated;

NOTIFY pgrst, 'reload schema';

COMMIT;
