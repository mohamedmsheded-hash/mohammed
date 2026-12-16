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
		WHEN 'DEL' THEN 'page_delivery_view'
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
		WHEN 'DEL' THEN 'DEL'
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
