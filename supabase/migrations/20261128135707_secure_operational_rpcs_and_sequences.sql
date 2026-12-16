ALTER FUNCTION public.rpc_receive_goods_with_layers(UUID)
	RENAME TO rpc_receive_goods_with_layers_core;
REVOKE ALL ON FUNCTION public.rpc_receive_goods_with_layers_core(UUID)
	FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.rpc_receive_goods_with_layers(p_receipt_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
	v_profile_org_id UUID;
	v_receipt_org_id UUID;
	v_role_code VARCHAR;
BEGIN
	IF auth.uid() IS NULL THEN
		RAISE EXCEPTION 'يجب تسجيل الدخول لترحيل إذن الاستلام';
	END IF;

	SELECT organization_id, role_code
	INTO v_profile_org_id, v_role_code
	FROM public.profiles
	WHERE id = auth.uid() AND is_active = true;

	IF v_profile_org_id IS NULL THEN
		RAISE EXCEPTION 'حساب الموظف غير موجود أو غير نشط';
	END IF;

	IF v_role_code <> 'ADMIN'
		 AND NOT public.user_has_permission('purchases_create') THEN
		RAISE EXCEPTION 'ليس لديك صلاحية ترحيل أذون الاستلام';
	END IF;

	SELECT organization_id INTO v_receipt_org_id
	FROM public.goods_receipts
	WHERE id = p_receipt_id;

	IF v_receipt_org_id IS NULL OR v_receipt_org_id <> v_profile_org_id THEN
		RAISE EXCEPTION 'إذن الاستلام لا يتبع المؤسسة الحالية';
	END IF;

	RETURN public.rpc_receive_goods_with_layers_core(p_receipt_id);
END;
$$;
REVOKE ALL ON FUNCTION public.rpc_receive_goods_with_layers(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_receive_goods_with_layers(UUID) TO authenticated;

ALTER FUNCTION public.rpc_process_sales_return(UUID, DATE, TEXT, VARCHAR, UUID, UUID, JSONB)
	RENAME TO rpc_process_sales_return_core;
REVOKE ALL ON FUNCTION public.rpc_process_sales_return_core(UUID, DATE, TEXT, VARCHAR, UUID, UUID, JSONB)
	FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.rpc_process_sales_return(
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
		 AND NOT public.user_has_permission('sales_cancel') THEN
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

	RETURN public.rpc_process_sales_return_core(
		p_original_invoice_id, p_return_date, p_reason, p_refund_method,
		p_cashbox_id, p_approved_by, p_lines
	);
END;
$$;
REVOKE ALL ON FUNCTION public.rpc_process_sales_return(UUID, DATE, TEXT, VARCHAR, UUID, UUID, JSONB)
	FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_process_sales_return(UUID, DATE, TEXT, VARCHAR, UUID, UUID, JSONB)
	TO authenticated;

ALTER FUNCTION public.rpc_create_delivery_order(UUID, UUID, UUID, TEXT, VARCHAR, TEXT, JSONB)
	RENAME TO rpc_create_delivery_order_core;
REVOKE ALL ON FUNCTION public.rpc_create_delivery_order_core(UUID, UUID, UUID, TEXT, VARCHAR, TEXT, JSONB)
	FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.rpc_create_delivery_order(
	p_invoice_id UUID,
	p_vehicle_id UUID,
	p_driver_id UUID,
	p_destination_address TEXT,
	p_recipient_phone VARCHAR,
	p_notes TEXT,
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
	v_item JSONB;
BEGIN
	IF auth.uid() IS NULL THEN
		RAISE EXCEPTION 'يجب تسجيل الدخول لإنشاء أمر التوصيل';
	END IF;

	SELECT organization_id, role_code
	INTO v_profile_org_id, v_role_code
	FROM public.profiles
	WHERE id = auth.uid() AND is_active = true;

	IF v_profile_org_id IS NULL THEN
		RAISE EXCEPTION 'حساب الموظف غير موجود أو غير نشط';
	END IF;

	IF v_role_code <> 'ADMIN'
		 AND NOT public.user_has_permission('page_delivery_view') THEN
		RAISE EXCEPTION 'ليس لديك صلاحية إدارة أوامر التوصيل';
	END IF;

	SELECT organization_id INTO v_invoice_org_id
	FROM public.sales_invoices
	WHERE id = p_invoice_id AND status = 'APPROVED';

	IF v_invoice_org_id IS NULL OR v_invoice_org_id <> v_profile_org_id THEN
		RAISE EXCEPTION 'الفاتورة غير معتمدة أو لا تتبع المؤسسة الحالية';
	END IF;

	IF p_vehicle_id IS NOT NULL AND NOT EXISTS (
		SELECT 1 FROM public.vehicles
		WHERE id = p_vehicle_id AND organization_id = v_profile_org_id AND is_active = true
	) THEN
		RAISE EXCEPTION 'المركبة لا تتبع المؤسسة الحالية أو غير نشطة';
	END IF;

	IF p_driver_id IS NOT NULL AND NOT EXISTS (
		SELECT 1 FROM public.drivers
		WHERE id = p_driver_id AND organization_id = v_profile_org_id AND is_active = true
	) THEN
		RAISE EXCEPTION 'السائق لا يتبع المؤسسة الحالية أو غير نشط';
	END IF;

	IF jsonb_typeof(p_lines) IS DISTINCT FROM 'array' OR jsonb_array_length(p_lines) = 0 THEN
		RAISE EXCEPTION 'يجب تحديد بند واحد على الأقل للتوصيل';
	END IF;

	FOR v_item IN
		SELECT line.element FROM jsonb_array_elements(p_lines) AS line(element)
	LOOP
		IF COALESCE((v_item ->> 'quantity_to_deliver')::NUMERIC, 0) <= 0
			 OR NOT EXISTS (
				 SELECT 1 FROM public.sales_invoice_lines
				 WHERE id = (v_item ->> 'sales_invoice_line_id')::UUID
					 AND sales_invoice_id = p_invoice_id
			 ) THEN
			RAISE EXCEPTION 'أحد بنود التوصيل غير صالح للفاتورة المحددة';
		END IF;
	END LOOP;

	RETURN public.rpc_create_delivery_order_core(
		p_invoice_id, p_vehicle_id, p_driver_id, p_destination_address,
		p_recipient_phone, p_notes, p_lines
	);
END;
$$;
REVOKE ALL ON FUNCTION public.rpc_create_delivery_order(UUID, UUID, UUID, TEXT, VARCHAR, TEXT, JSONB)
	FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_create_delivery_order(UUID, UUID, UUID, TEXT, VARCHAR, TEXT, JSONB)
	TO authenticated;

ALTER FUNCTION public.rpc_update_delivery_status(UUID, VARCHAR, TEXT, TEXT)
	RENAME TO rpc_update_delivery_status_core;
REVOKE ALL ON FUNCTION public.rpc_update_delivery_status_core(UUID, VARCHAR, TEXT, TEXT)
	FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.rpc_update_delivery_status(
	p_delivery_id UUID,
	p_new_status VARCHAR,
	p_proof_of_delivery_url TEXT DEFAULT NULL,
	p_notes TEXT DEFAULT NULL
) RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
	v_profile_org_id UUID;
	v_delivery_org_id UUID;
	v_role_code VARCHAR;
BEGIN
	IF auth.uid() IS NULL THEN
		RAISE EXCEPTION 'يجب تسجيل الدخول لتحديث أمر التوصيل';
	END IF;

	SELECT organization_id, role_code
	INTO v_profile_org_id, v_role_code
	FROM public.profiles
	WHERE id = auth.uid() AND is_active = true;

	IF v_profile_org_id IS NULL THEN
		RAISE EXCEPTION 'حساب الموظف غير موجود أو غير نشط';
	END IF;

	IF v_role_code <> 'ADMIN'
		 AND NOT public.user_has_permission('inventory_dispatch') THEN
		RAISE EXCEPTION 'ليس لديك صلاحية تحديث حالة أوامر التوصيل';
	END IF;

	IF p_new_status NOT IN ('DISPATCHED', 'DELIVERED', 'CANCELLED') THEN
		RAISE EXCEPTION 'حالة التوصيل غير صالحة';
	END IF;

	SELECT organization_id INTO v_delivery_org_id
	FROM public.delivery_orders
	WHERE id = p_delivery_id;

	IF v_delivery_org_id IS NULL OR v_delivery_org_id <> v_profile_org_id THEN
		RAISE EXCEPTION 'أمر التوصيل لا يتبع المؤسسة الحالية';
	END IF;

	RETURN public.rpc_update_delivery_status_core(
		p_delivery_id, p_new_status, p_proof_of_delivery_url, p_notes
	);
END;
$$;
REVOKE ALL ON FUNCTION public.rpc_update_delivery_status(UUID, VARCHAR, TEXT, TEXT)
	FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_update_delivery_status(UUID, VARCHAR, TEXT, TEXT)
	TO authenticated;

CREATE OR REPLACE FUNCTION public.get_next_document_number(
	p_org_id UUID,
	p_doc_type VARCHAR,
	p_prefix VARCHAR
) RETURNS VARCHAR
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
	v_year INTEGER := EXTRACT(YEAR FROM CURRENT_DATE);
	v_next_value BIGINT;
	v_profile_org_id UUID;
	v_role_code VARCHAR;
	v_required_permission VARCHAR;
	v_expected_prefix VARCHAR;
BEGIN
	IF auth.uid() IS NULL THEN
		RAISE EXCEPTION 'يجب تسجيل الدخول لإنشاء رقم المستند';
	END IF;

	SELECT organization_id, role_code
	INTO v_profile_org_id, v_role_code
	FROM public.profiles
	WHERE id = auth.uid() AND is_active = true;

	IF v_profile_org_id IS NULL OR v_profile_org_id <> p_org_id THEN
		RAISE EXCEPTION 'المؤسسة المحددة لا تتبع المستخدم الحالي';
	END IF;

	v_required_permission := CASE p_doc_type
		WHEN 'INV' THEN 'sales_create'
		WHEN 'GR' THEN 'purchases_create'
		WHEN 'REC' THEN 'finance_receipt'
		WHEN 'PAY' THEN 'finance_payment'
		WHEN 'QUO' THEN 'page_quotes_view'
		WHEN 'RES' THEN 'sales_create'
		WHEN 'RET' THEN 'sales_cancel'
		WHEN 'SUPTX' THEN 'purchases_create'
		ELSE NULL
	END;

	v_expected_prefix := CASE p_doc_type
		WHEN 'INV' THEN 'INV'
		WHEN 'GR' THEN 'GR'
		WHEN 'REC' THEN 'REC'
		WHEN 'PAY' THEN 'PAY'
		WHEN 'QUO' THEN 'QUO'
		WHEN 'RES' THEN 'RES'
		WHEN 'RET' THEN 'RET'
		WHEN 'SUPTX' THEN 'SUP'
		ELSE NULL
	END;

	IF v_required_permission IS NULL OR p_prefix IS DISTINCT FROM v_expected_prefix THEN
		RAISE EXCEPTION 'نوع أو بادئة المستند غير صالحة';
	END IF;

	IF v_role_code <> 'ADMIN'
		 AND NOT public.user_has_permission(v_required_permission)
		 AND NOT (p_doc_type = 'SUPTX' AND public.user_has_permission('finance_payment')) THEN
		RAISE EXCEPTION 'ليس لديك صلاحية إنشاء هذا النوع من المستندات';
	END IF;

	INSERT INTO public.document_sequences (organization_id, document_type, prefix, fiscal_year, current_value)
	VALUES (p_org_id, p_doc_type, p_prefix, v_year, 1)
	ON CONFLICT (organization_id, document_type, fiscal_year)
	DO UPDATE SET current_value = public.document_sequences.current_value + 1
	RETURNING current_value INTO v_next_value;

	RETURN p_prefix || '-' || v_year::TEXT || '-' || LPAD(v_next_value::TEXT, 5, '0');
END;
$$;
REVOKE ALL ON FUNCTION public.get_next_document_number(UUID, VARCHAR, VARCHAR) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_next_document_number(UUID, VARCHAR, VARCHAR) TO authenticated;
