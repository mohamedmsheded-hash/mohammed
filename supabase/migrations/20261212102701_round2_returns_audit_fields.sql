ALTER TABLE public.sales_returns
	ADD COLUMN IF NOT EXISTS refund_method VARCHAR(10) NOT NULL DEFAULT 'CREDIT',
	ADD COLUMN IF NOT EXISTS cashbox_id UUID REFERENCES public.cashboxes(id) ON DELETE SET NULL;

DO $$
BEGIN
	IF NOT EXISTS (
		SELECT 1 FROM pg_constraint
		WHERE conname = 'sales_returns_refund_method_valid'
			AND conrelid = 'public.sales_returns'::regclass
	) THEN
		ALTER TABLE public.sales_returns
			ADD CONSTRAINT sales_returns_refund_method_valid
			CHECK (refund_method IN ('CASH', 'CREDIT')) NOT VALID;
	END IF;
END;
$$;

ALTER TABLE public.sales_returns
	VALIDATE CONSTRAINT sales_returns_refund_method_valid;

UPDATE public.sales_returns AS sales_return
SET refund_method = 'CASH',
		cashbox_id = (
			SELECT movement.cashbox_id
			FROM public.cash_movements AS movement
			WHERE movement.source_doc_type = 'SALES_RETURN'
				AND movement.source_doc_id = sales_return.id
				AND movement.movement_type = 'PAYMENT'
			ORDER BY movement.created_at DESC
			LIMIT 1
		)
WHERE EXISTS (
	SELECT 1
	FROM public.cash_movements AS movement
	WHERE movement.source_doc_type = 'SALES_RETURN'
		AND movement.source_doc_id = sales_return.id
		AND movement.movement_type = 'PAYMENT'
);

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
