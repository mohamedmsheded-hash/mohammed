-- Round 9: reconcile legacy duplicate return numbers and harden atomic RET generation.
-- Existing invoice links are preserved; duplicate rows keep original_invoice_id unchanged.

DO $$
DECLARE
    duplicate_group RECORD;
    duplicate_row RECORD;
    next_value BIGINT;
    new_number VARCHAR(50);
BEGIN
    FOR duplicate_group IN
        SELECT organization_id, return_number
        FROM public.sales_returns
        GROUP BY organization_id, return_number
        HAVING count(*) > 1
    LOOP
        FOR duplicate_row IN
            SELECT id, return_date
            FROM public.sales_returns
            WHERE organization_id = duplicate_group.organization_id
              AND return_number = duplicate_group.return_number
            ORDER BY created_at ASC NULLS LAST, id ASC
            OFFSET 1
        LOOP
            INSERT INTO public.document_sequences
                (organization_id, document_type, prefix, fiscal_year, current_value)
            VALUES
                (duplicate_group.organization_id, 'RET', 'RET',
                 EXTRACT(YEAR FROM duplicate_row.return_date)::INTEGER, 1)
            ON CONFLICT (organization_id, document_type, fiscal_year)
            DO UPDATE
              SET current_value = public.document_sequences.current_value + 1,
                  prefix = 'RET'
            RETURNING public.document_sequences.current_value INTO next_value;

            new_number := 'RET-' || (EXTRACT(YEAR FROM duplicate_row.return_date)::TEXT)
                || '-' || LPAD(next_value::TEXT, 5, '0');

            UPDATE public.sales_returns
            SET return_number = new_number
            WHERE id = duplicate_row.id;
        END LOOP;
    END LOOP;
END $$;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conrelid = 'public.sales_returns'::regclass
          AND contype = 'u'
          AND pg_get_constraintdef(oid) = 'UNIQUE (organization_id, return_number)'
    ) THEN
        ALTER TABLE public.sales_returns
            ADD CONSTRAINT uq_sales_return_num
            UNIQUE (organization_id, return_number);
    END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS uq_sales_returns_org_return_number
    ON public.sales_returns (organization_id, return_number);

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

    PERFORM pg_advisory_xact_lock(hashtextextended(p_org_id::TEXT || ':' || p_doc_type || ':' || v_year::TEXT, 0));

    INSERT INTO public.document_sequences (organization_id, document_type, prefix, fiscal_year, current_value)
    VALUES (p_org_id, p_doc_type, p_prefix, v_year, 1)
    ON CONFLICT (organization_id, document_type, fiscal_year)
    DO UPDATE
      SET current_value = public.document_sequences.current_value + 1,
          prefix = EXCLUDED.prefix
    RETURNING current_value INTO v_next_value;

    RETURN p_prefix || '-' || v_year::TEXT || '-' || LPAD(v_next_value::TEXT, 5, '0');
END;
$$;

REVOKE ALL ON FUNCTION public.get_next_document_number(UUID, VARCHAR, VARCHAR) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_next_document_number(UUID, VARCHAR, VARCHAR) TO authenticated;
