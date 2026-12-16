DO $$
BEGIN
	IF NOT EXISTS (
		SELECT 1
		FROM pg_constraint
		WHERE conname = 'customers_name_ar_nonblank'
			AND conrelid = 'public.customers'::regclass
	) THEN
		ALTER TABLE public.customers
			ADD CONSTRAINT customers_name_ar_nonblank
			CHECK (length(btrim(name_ar)) >= 2) NOT VALID;
	END IF;
END;
$$;

ALTER TABLE public.customers
	VALIDATE CONSTRAINT customers_name_ar_nonblank;

CREATE OR REPLACE FUNCTION public.enforce_sales_line_unit_precision()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
	v_unit_name TEXT;
	v_decimal_places INTEGER;
BEGIN
	SELECT name_ar, decimal_places
	INTO v_unit_name, v_decimal_places
	FROM public.units
	WHERE id = NEW.entered_unit_id;

	IF NOT FOUND THEN
		RAISE EXCEPTION 'وحدة القياس المحددة غير موجودة';
	END IF;

	IF NEW.entered_quantity <> round(NEW.entered_quantity, v_decimal_places) THEN
		RAISE EXCEPTION 'الكمية لا تقبل كسورًا بوحدة %', v_unit_name;
	END IF;

	RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS enforce_sales_line_unit_precision
	ON public.sales_invoice_lines;

CREATE TRIGGER enforce_sales_line_unit_precision
BEFORE INSERT OR UPDATE OF entered_quantity, entered_unit_id
ON public.sales_invoice_lines
FOR EACH ROW
EXECUTE FUNCTION public.enforce_sales_line_unit_precision();

CREATE OR REPLACE FUNCTION public.rpc_cancel_sales_invoice(
	p_invoice_id UUID,
	p_cancelled_by UUID,
	p_reason TEXT,
	p_refund_cash BOOLEAN DEFAULT false
) RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
	v_inv RECORD;
	v_profile_org_id UUID;
	v_role_code TEXT;
	v_permissions JSONB;
	v_paid NUMERIC(15,2);
BEGIN
	IF auth.uid() IS NULL OR p_cancelled_by IS DISTINCT FROM auth.uid() THEN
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
		 AND COALESCE(v_permissions -> 'sales_cancel', 'false'::jsonb) <> 'true'::jsonb THEN
		RAISE EXCEPTION 'ليس لديك صلاحية إلغاء الفواتير';
	END IF;

	SELECT * INTO v_inv
	FROM public.sales_invoices
	WHERE id = p_invoice_id
		AND organization_id = v_profile_org_id
	FOR UPDATE;

	IF NOT FOUND THEN
		RAISE EXCEPTION 'الفاتورة غير موجودة في المؤسسة الحالية';
	END IF;

	IF v_inv.status = 'DRAFT' THEN
		v_paid := LEAST(COALESCE(v_inv.paid_amount, 0), COALESCE(v_inv.total_amount, 0));

		UPDATE public.sales_invoices
		SET status = 'CANCELLED',
				paid_amount = v_paid,
				cancelled_by = p_cancelled_by,
				cancelled_at = now(),
				cancellation_reason = NULLIF(BTRIM(COALESCE(p_reason, '')), ''),
				updated_at = now()
		WHERE id = p_invoice_id;

		INSERT INTO public.audit_logs (
			organization_id, user_id, action, entity_name, entity_id, old_values, new_values
		) VALUES (
			v_inv.organization_id,
			p_cancelled_by,
			'CANCEL_DRAFT_INVOICE',
			'sales_invoices',
			v_inv.id,
			jsonb_build_object('status', v_inv.status, 'invoice_number', v_inv.invoice_number),
			jsonb_build_object('status', 'CANCELLED', 'reason', NULLIF(BTRIM(COALESCE(p_reason, '')), ''), 'paid_amount', v_paid)
		);

		RETURN jsonb_build_object(
			'success', true,
			'invoice_id', v_inv.id,
			'invoice_number', v_inv.invoice_number,
			'status', 'CANCELLED'
		);
	END IF;

	RAISE EXCEPTION 'لا يمكن إلغاء الفاتورة المعتمدة مباشرة. استخدم شاشة المرتجعات لتسجيل رد البضاعة أو المبلغ مع السبب.';
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_cancel_sales_invoice(UUID, UUID, TEXT, BOOLEAN) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_cancel_sales_invoice(UUID, UUID, TEXT, BOOLEAN) TO authenticated;
