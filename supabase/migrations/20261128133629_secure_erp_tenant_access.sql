ALTER FUNCTION public.auth_org_id() SET search_path = public, pg_temp;
ALTER FUNCTION public.user_has_permission(VARCHAR) SET search_path = public, pg_temp;
ALTER FUNCTION public.user_has_any_permission(TEXT[]) SET search_path = public, pg_temp;
ALTER FUNCTION public.user_can_access_warehouse(UUID, VARCHAR) SET search_path = public, pg_temp;

REVOKE ALL ON FUNCTION public.auth_org_id() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.user_has_permission(VARCHAR) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.user_has_any_permission(TEXT[]) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.user_can_access_warehouse(UUID, VARCHAR) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.handle_new_auth_user() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.auth_org_id() TO authenticated;
GRANT EXECUTE ON FUNCTION public.user_has_permission(VARCHAR) TO authenticated;
GRANT EXECUTE ON FUNCTION public.user_has_any_permission(TEXT[]) TO authenticated;
GRANT EXECUTE ON FUNCTION public.user_can_access_warehouse(UUID, VARCHAR) TO authenticated;

ALTER TABLE public.units ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.brands ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cost_allocations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.delivery_order_lines ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.document_sequences ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.goods_receipt_expenses ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.import_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inventory_cost_layers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.permissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.product_unit_conversions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.purchase_order_lines ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.purchase_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.receipt_allocations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.role_permissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.roles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_roles ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS units_authenticated_read ON public.units;
CREATE POLICY units_authenticated_read ON public.units
	FOR SELECT TO authenticated USING (true);

DROP POLICY IF EXISTS brands_org_read ON public.brands;
CREATE POLICY brands_org_read ON public.brands
	FOR SELECT TO authenticated
	USING (
		organization_id = (SELECT public.auth_org_id())
		AND (
			(SELECT public.user_has_permission('page_products_view'))
			OR (SELECT public.user_has_permission('admin_system_settings'))
		)
	);

DROP POLICY IF EXISTS goods_receipt_expenses_org_read ON public.goods_receipt_expenses;
CREATE POLICY goods_receipt_expenses_org_read ON public.goods_receipt_expenses
	FOR SELECT TO authenticated
	USING (
		EXISTS (
			SELECT 1 FROM public.goods_receipts receipt
			WHERE receipt.id = goods_receipt_id
				AND receipt.organization_id = (SELECT public.auth_org_id())
		)
		AND (
			(SELECT public.user_has_permission('page_purchases_view'))
			OR (SELECT public.user_has_permission('admin_system_settings'))
		)
	);

DROP POLICY IF EXISTS goods_receipt_expenses_org_insert ON public.goods_receipt_expenses;
CREATE POLICY goods_receipt_expenses_org_insert ON public.goods_receipt_expenses
	FOR INSERT TO authenticated
	WITH CHECK (
		EXISTS (
			SELECT 1 FROM public.goods_receipts receipt
			WHERE receipt.id = goods_receipt_id
				AND receipt.organization_id = (SELECT public.auth_org_id())
		)
		AND (SELECT public.user_has_permission('purchases_create'))
	);

DROP POLICY IF EXISTS product_unit_conversions_org_read ON public.product_unit_conversions;
CREATE POLICY product_unit_conversions_org_read ON public.product_unit_conversions
	FOR SELECT TO authenticated
	USING (
		EXISTS (
			SELECT 1 FROM public.products product
			WHERE product.id = product_id
				AND product.organization_id = (SELECT public.auth_org_id())
		)
		AND (
			(SELECT public.user_has_permission('page_products_view'))
			OR (SELECT public.user_has_permission('admin_system_settings'))
		)
	);

DROP POLICY IF EXISTS inventory_cost_layers_org_read ON public.inventory_cost_layers;
CREATE POLICY inventory_cost_layers_org_read ON public.inventory_cost_layers
	FOR SELECT TO authenticated
	USING (
		organization_id = (SELECT public.auth_org_id())
		AND (SELECT public.user_can_access_warehouse(warehouse_id, 'VIEW'))
		AND (
			(SELECT public.user_has_permission('reports_view_profit'))
			OR (SELECT public.user_has_permission('purchases_landed_cost'))
			OR (SELECT public.user_has_permission('admin_system_settings'))
		)
	);

DROP POLICY IF EXISTS cost_allocations_org_read ON public.cost_allocations;
CREATE POLICY cost_allocations_org_read ON public.cost_allocations
	FOR SELECT TO authenticated
	USING (
		EXISTS (
			SELECT 1
			FROM public.sales_invoice_lines line
			JOIN public.sales_invoices invoice ON invoice.id = line.sales_invoice_id
			WHERE line.id = sales_invoice_line_id
				AND invoice.organization_id = (SELECT public.auth_org_id())
		)
		AND (
			(SELECT public.user_has_permission('reports_view_profit'))
			OR (SELECT public.user_has_permission('admin_system_settings'))
		)
	);

DROP POLICY IF EXISTS delivery_order_lines_org_read ON public.delivery_order_lines;
CREATE POLICY delivery_order_lines_org_read ON public.delivery_order_lines
	FOR SELECT TO authenticated
	USING (
		EXISTS (
			SELECT 1 FROM public.delivery_orders delivery
			WHERE delivery.id = delivery_order_id
				AND delivery.organization_id = (SELECT public.auth_org_id())
		)
		AND (
			(SELECT public.user_has_permission('page_delivery_view'))
			OR (SELECT public.user_has_permission('admin_system_settings'))
		)
	);

DROP POLICY IF EXISTS purchase_orders_org_read ON public.purchase_orders;
CREATE POLICY purchase_orders_org_read ON public.purchase_orders
	FOR SELECT TO authenticated
	USING (
		organization_id = (SELECT public.auth_org_id())
		AND (
			(SELECT public.user_has_permission('page_purchases_view'))
			OR (SELECT public.user_has_permission('admin_system_settings'))
		)
	);

DROP POLICY IF EXISTS purchase_order_lines_org_read ON public.purchase_order_lines;
CREATE POLICY purchase_order_lines_org_read ON public.purchase_order_lines
	FOR SELECT TO authenticated
	USING (
		EXISTS (
			SELECT 1 FROM public.purchase_orders purchase
			WHERE purchase.id = purchase_order_id
				AND purchase.organization_id = (SELECT public.auth_org_id())
				AND (
					(SELECT public.user_has_permission('page_purchases_view'))
					OR (SELECT public.user_has_permission('admin_system_settings'))
				)
		)
	);

DROP POLICY IF EXISTS receipt_allocations_org_read ON public.receipt_allocations;
CREATE POLICY receipt_allocations_org_read ON public.receipt_allocations
	FOR SELECT TO authenticated
	USING (
		EXISTS (
			SELECT 1 FROM public.receipts receipt
			WHERE receipt.id = receipt_id
				AND receipt.organization_id = (SELECT public.auth_org_id())
		)
		AND (
			(SELECT public.user_has_permission('finance_view_ledger'))
			OR (SELECT public.user_has_permission('admin_system_settings'))
		)
	);

DROP POLICY IF EXISTS document_sequences_admin_read ON public.document_sequences;
CREATE POLICY document_sequences_admin_read ON public.document_sequences
	FOR SELECT TO authenticated
	USING (
		organization_id = (SELECT public.auth_org_id())
		AND (SELECT public.user_has_permission('admin_system_settings'))
	);

DROP POLICY IF EXISTS import_jobs_admin_read ON public.import_jobs;
CREATE POLICY import_jobs_admin_read ON public.import_jobs
	FOR SELECT TO authenticated
	USING (
		organization_id = (SELECT public.auth_org_id())
		AND (
			(SELECT public.user_has_permission('page_excel_view'))
			OR (SELECT public.user_has_permission('admin_system_settings'))
		)
	);

DROP POLICY IF EXISTS roles_server_only ON public.roles;
CREATE POLICY roles_server_only ON public.roles
	FOR ALL TO anon, authenticated USING (false) WITH CHECK (false);

DROP POLICY IF EXISTS permissions_server_only ON public.permissions;
CREATE POLICY permissions_server_only ON public.permissions
	FOR ALL TO anon, authenticated USING (false) WITH CHECK (false);

DROP POLICY IF EXISTS role_permissions_server_only ON public.role_permissions;
CREATE POLICY role_permissions_server_only ON public.role_permissions
	FOR ALL TO anon, authenticated USING (false) WITH CHECK (false);

DROP POLICY IF EXISTS user_roles_server_only ON public.user_roles;
CREATE POLICY user_roles_server_only ON public.user_roles
	FOR ALL TO anon, authenticated USING (false) WITH CHECK (false);

REVOKE ALL ON public.permissions, public.role_permissions, public.roles, public.user_roles
	FROM anon, authenticated;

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
	v_role_code VARCHAR;
	v_permissions JSONB;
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

	SELECT organization_id INTO v_invoice_org_id
	FROM public.sales_invoices
	WHERE id = p_invoice_id;

	IF v_invoice_org_id IS NULL OR v_invoice_org_id <> v_profile_org_id THEN
		RAISE EXCEPTION 'الفاتورة غير موجودة في المؤسسة الحالية';
	END IF;

	RETURN public.rpc_approve_sales_invoice(p_invoice_id, p_approved_by);
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_approve_sales_invoice(UUID, UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rpc_approve_sales_invoice_secure(UUID, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_approve_sales_invoice_secure(UUID, UUID) TO authenticated;

ALTER FUNCTION public.rpc_create_supplier_transaction(
	UUID, UUID, UUID, UUID, VARCHAR, DATE, NUMERIC, TEXT, JSONB, UUID
) RENAME TO rpc_create_supplier_transaction_core;

REVOKE ALL ON FUNCTION public.rpc_create_supplier_transaction_core(
	UUID, UUID, UUID, UUID, VARCHAR, DATE, NUMERIC, TEXT, JSONB, UUID
) FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.rpc_create_supplier_transaction(
	p_org_id UUID,
	p_supplier_id UUID,
	p_warehouse_id UUID,
	p_cashbox_id UUID,
	p_tx_type VARCHAR,
	p_tx_date DATE,
	p_amount NUMERIC(15,2),
	p_notes TEXT,
	p_lines JSONB,
	p_created_by UUID
) RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
	v_profile_org_id UUID;
	v_role_code VARCHAR;
	v_permissions JSONB;
	v_line JSONB;
BEGIN
	IF auth.uid() IS NULL OR p_created_by IS DISTINCT FROM auth.uid() THEN
		RAISE EXCEPTION 'يجب تسجيل الدخول لتنفيذ حركة المورد';
	END IF;

	SELECT organization_id, role_code, permissions_json
	INTO v_profile_org_id, v_role_code, v_permissions
	FROM public.profiles
	WHERE id = auth.uid() AND is_active = true;

	IF v_profile_org_id IS NULL OR v_profile_org_id <> p_org_id THEN
		RAISE EXCEPTION 'المؤسسة المحددة لا تتبع المستخدم الحالي';
	END IF;

	IF v_role_code <> 'ADMIN'
		 AND COALESCE(v_permissions -> 'purchases_create', 'false'::jsonb) <> 'true'::jsonb
		 AND COALESCE(v_permissions -> 'finance_payment', 'false'::jsonb) <> 'true'::jsonb THEN
		RAISE EXCEPTION 'ليس لديك صلاحية تنفيذ حركات الموردين';
	END IF;

	IF p_tx_type NOT IN ('SUPPLIER_RETURN', 'SCRAP_BARTER_OUT', 'ADVANCE_PAYMENT', 'BONUS_CREDIT')
		 OR COALESCE(p_amount, 0) < 0 THEN
		RAISE EXCEPTION 'بيانات حركة المورد غير صالحة';
	END IF;

	IF NOT EXISTS (
		SELECT 1 FROM public.suppliers
		WHERE id = p_supplier_id AND organization_id = p_org_id
	) THEN
		RAISE EXCEPTION 'المورد لا يتبع المؤسسة الحالية';
	END IF;

	IF p_warehouse_id IS NOT NULL AND NOT EXISTS (
		SELECT 1 FROM public.warehouses
		WHERE id = p_warehouse_id AND organization_id = p_org_id AND is_active = true
	) THEN
		RAISE EXCEPTION 'المخزن لا يتبع المؤسسة الحالية أو غير نشط';
	END IF;

	IF p_cashbox_id IS NOT NULL AND NOT EXISTS (
		SELECT 1 FROM public.cashboxes
		WHERE id = p_cashbox_id AND organization_id = p_org_id
	) THEN
		RAISE EXCEPTION 'الخزينة لا تتبع المؤسسة الحالية';
	END IF;

	FOR v_line IN
		SELECT line.element
		FROM jsonb_array_elements(COALESCE(p_lines, '[]'::jsonb)) AS line(element)
	LOOP
		IF COALESCE((v_line ->> 'quantity')::NUMERIC, 0) <= 0
			 OR COALESCE((v_line ->> 'unit_price')::NUMERIC, -1) < 0
			 OR NOT EXISTS (
				 SELECT 1 FROM public.products
				 WHERE id = (v_line ->> 'product_id')::UUID
					 AND organization_id = p_org_id
			 )
			 OR NOT EXISTS (
				 SELECT 1 FROM public.units
				 WHERE id = (v_line ->> 'unit_id')::UUID
			 ) THEN
			RAISE EXCEPTION 'أحد بنود حركة المورد غير صالح للمؤسسة الحالية';
		END IF;
	END LOOP;

	RETURN public.rpc_create_supplier_transaction_core(
		p_org_id, p_supplier_id, p_warehouse_id, p_cashbox_id, p_tx_type,
		p_tx_date, p_amount, p_notes, p_lines, p_created_by
	);
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_create_supplier_transaction(
	UUID, UUID, UUID, UUID, VARCHAR, DATE, NUMERIC, TEXT, JSONB, UUID
) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_create_supplier_transaction(
	UUID, UUID, UUID, UUID, VARCHAR, DATE, NUMERIC, TEXT, JSONB, UUID
) TO authenticated;

DO $$
DECLARE
	v_function RECORD;
	v_fk RECORD;
	v_columns TEXT;
	v_index_name TEXT;
BEGIN
	FOR v_function IN
		SELECT p.oid::regprocedure AS signature
		FROM pg_proc p
		JOIN pg_namespace n ON n.oid = p.pronamespace
		WHERE n.nspname = 'public'
			AND p.prosecdef
			AND NOT EXISTS (
				SELECT 1
				FROM unnest(COALESCE(p.proconfig, ARRAY[]::TEXT[])) AS setting
				WHERE setting LIKE 'search_path=%'
			)
	LOOP
		EXECUTE format('ALTER FUNCTION %s SET search_path = public, pg_temp', v_function.signature);
	END LOOP;

	FOR v_fk IN
		SELECT foreign_key.conrelid, foreign_key.conname, foreign_key.conkey
		FROM pg_constraint AS foreign_key
		JOIN pg_namespace AS schema_namespace ON schema_namespace.oid = foreign_key.connamespace
		WHERE foreign_key.contype = 'f'
			AND schema_namespace.nspname = 'public'
			AND NOT EXISTS (
				SELECT 1
				FROM pg_index index_data
				WHERE index_data.indrelid = foreign_key.conrelid
					AND index_data.indisvalid
					AND index_data.indisready
					AND index_data.indpred IS NULL
					  AND index_data.indnkeyatts >= cardinality(foreign_key.conkey)
					AND (
						SELECT array_agg(column_data.attnum::SMALLINT ORDER BY column_data.ordinality)
						FROM unnest(index_data.indkey::SMALLINT[]) WITH ORDINALITY AS column_data(attnum, ordinality)
						WHERE column_data.ordinality <= cardinality(foreign_key.conkey)
					) = foreign_key.conkey
			)
	LOOP
		SELECT string_agg(format('%I', attribute.attname), ', ' ORDER BY key_column.ordinality)
		INTO v_columns
		FROM unnest(v_fk.conkey) WITH ORDINALITY AS key_column(attnum, ordinality)
		JOIN pg_attribute attribute
			ON attribute.attrelid = v_fk.conrelid
		 AND attribute.attnum = key_column.attnum;

		v_index_name := left('ix_' || (v_fk.conrelid::regclass)::TEXT || '_' || v_fk.conname, 50)
			|| '_' || substr(md5(v_fk.conrelid::TEXT || v_fk.conname), 1, 8);

		EXECUTE format(
			'CREATE INDEX IF NOT EXISTS %I ON %s (%s)',
			v_index_name,
			v_fk.conrelid::regclass,
			v_columns
		);
	END LOOP;
END;
$$;
