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

	UPDATE public.sales_returns
	SET refund_method = p_refund_method,
			cashbox_id = CASE WHEN p_refund_method = 'CASH' THEN p_cashbox_id ELSE NULL END
	WHERE id = (v_result->>'return_id')::UUID;

	IF NOT FOUND THEN
		RAISE EXCEPTION 'تعذر حفظ طريقة تسوية المرتجع';
	END IF;

	RETURN v_result;
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_process_sales_return(UUID, DATE, TEXT, VARCHAR, UUID, UUID, JSONB)
	FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_process_sales_return(UUID, DATE, TEXT, VARCHAR, UUID, UUID, JSONB)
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
		WHEN 'RET' THEN 'sales_return_approve'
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
