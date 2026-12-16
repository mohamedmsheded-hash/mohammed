ALTER TABLE public.expenses
  ADD COLUMN IF NOT EXISTS status VARCHAR(20) NOT NULL DEFAULT 'ACTIVE',
  ADD COLUMN IF NOT EXISTS cancelled_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS cancelled_by UUID REFERENCES public.profiles(id),
  ADD COLUMN IF NOT EXISTS cancellation_reason TEXT;

ALTER TABLE public.expenses
  DROP CONSTRAINT IF EXISTS expenses_status_check;
ALTER TABLE public.expenses
  ADD CONSTRAINT expenses_status_check CHECK (status IN ('ACTIVE', 'CANCELLED'));

CREATE OR REPLACE FUNCTION public.rpc_cancel_expense(
  p_expense_id UUID,
  p_reason TEXT
) RETURNS JSONB
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_expense RECORD;
  v_profile RECORD;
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
  IF NOT public.user_has_permission('finance_payment') THEN
    RAISE EXCEPTION 'ليس لديك صلاحية إلغاء المصروفات';
  END IF;
  IF trim(COALESCE(p_reason, '')) = '' THEN
    RAISE EXCEPTION 'سبب إلغاء المصروف مطلوب';
  END IF;

  SELECT * INTO v_expense
  FROM public.expenses
  WHERE id = p_expense_id;
  IF v_expense.id IS NULL THEN
    RAISE EXCEPTION 'المصروف غير موجود';
  END IF;
  IF v_expense.organization_id <> v_profile.organization_id THEN
    RAISE EXCEPTION 'لا يمكن إلغاء مصروف لمؤسسة أخرى';
  END IF;
  IF v_expense.status = 'CANCELLED' THEN
    RAISE EXCEPTION 'تم إلغاء هذا المصروف مسبقًا';
  END IF;

  UPDATE public.expenses
  SET status = 'CANCELLED',
      cancelled_at = now(),
      cancelled_by = auth.uid(),
      cancellation_reason = btrim(p_reason)
  WHERE id = p_expense_id;

  UPDATE public.cashboxes
  SET current_balance = current_balance + v_expense.amount
  WHERE id = v_expense.cashbox_id
    AND organization_id = v_expense.organization_id;

  INSERT INTO public.cash_movements (
    organization_id, cashbox_id, movement_type, amount,
    source_doc_type, source_doc_id, notes, created_by
  ) VALUES (
    v_expense.organization_id, v_expense.cashbox_id, 'ADJUSTMENT', v_expense.amount,
    'EXPENSE_REVERSAL', v_expense.id,
    'إلغاء مصروف رقم EXP-' || upper(left(v_expense.id::text, 8)) || ': ' || btrim(p_reason),
    auth.uid()
  );

  INSERT INTO public.audit_logs (
    organization_id, user_id, action, entity_name, entity_id, old_values, new_values
  ) VALUES (
    v_expense.organization_id, auth.uid(), 'CANCEL_EXPENSE', 'expenses', v_expense.id,
    jsonb_build_object('status', 'ACTIVE', 'amount', v_expense.amount, 'cashbox_id', v_expense.cashbox_id),
    jsonb_build_object('status', 'CANCELLED', 'reason', btrim(p_reason), 'cashbox_reversal_amount', v_expense.amount)
  );

  RETURN jsonb_build_object('success', true, 'expenseId', v_expense.id, 'reversedAmount', v_expense.amount);
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_cancel_expense(UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_cancel_expense(UUID, TEXT) TO authenticated;

ALTER TABLE public.supplier_transactions
  ADD COLUMN IF NOT EXISTS status VARCHAR(20) NOT NULL DEFAULT 'ACTIVE',
  ADD COLUMN IF NOT EXISTS cancelled_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS cancelled_by UUID REFERENCES public.profiles(id),
  ADD COLUMN IF NOT EXISTS cancellation_reason TEXT;

ALTER TABLE public.supplier_transactions
  DROP CONSTRAINT IF EXISTS supplier_transactions_status_check;
ALTER TABLE public.supplier_transactions
  ADD CONSTRAINT supplier_transactions_status_check CHECK (status IN ('ACTIVE', 'CANCELLED'));

CREATE OR REPLACE FUNCTION public.rpc_cancel_supplier_transaction(
  p_transaction_id UUID,
  p_reason TEXT
) RETURNS JSONB
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_tx RECORD;
  v_profile RECORD;
  v_line RECORD;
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
  IF NOT public.user_has_permission('purchases_create') THEN
    RAISE EXCEPTION 'ليس لديك صلاحية إلغاء حركة مورد';
  END IF;
  IF trim(COALESCE(p_reason, '')) = '' THEN
    RAISE EXCEPTION 'سبب إلغاء حركة المورد مطلوب';
  END IF;

  SELECT * INTO v_tx
  FROM public.supplier_transactions
  WHERE id = p_transaction_id;
  IF v_tx.id IS NULL THEN
    RAISE EXCEPTION 'حركة المورد غير موجودة';
  END IF;
  IF v_tx.organization_id <> v_profile.organization_id THEN
    RAISE EXCEPTION 'لا يمكن إلغاء حركة لمؤسسة أخرى';
  END IF;
  IF v_tx.status = 'CANCELLED' THEN
    RAISE EXCEPTION 'تم إلغاء حركة المورد مسبقًا';
  END IF;

  UPDATE public.supplier_transactions
  SET status = 'CANCELLED',
      cancelled_at = now(),
      cancelled_by = auth.uid(),
      cancellation_reason = btrim(p_reason)
  WHERE id = p_transaction_id;

  UPDATE public.suppliers
  SET current_balance = current_balance + v_tx.total_amount,
      updated_at = now()
  WHERE id = v_tx.supplier_id
    AND organization_id = v_tx.organization_id;

  IF v_tx.tx_type = 'ADVANCE_PAYMENT' AND v_tx.cashbox_id IS NOT NULL THEN
    UPDATE public.cashboxes
    SET current_balance = current_balance + v_tx.total_amount
    WHERE id = v_tx.cashbox_id
      AND organization_id = v_tx.organization_id;

    INSERT INTO public.cash_movements (
      organization_id, cashbox_id, movement_type, amount,
      source_doc_type, source_doc_id, notes, created_by
    ) VALUES (
      v_tx.organization_id, v_tx.cashbox_id, 'ADJUSTMENT', v_tx.total_amount,
      'SUPPLIER_TX_REVERSAL', v_tx.id,
      'إلغاء دفعة مقدمة للمورد ' || v_tx.tx_number || ': ' || btrim(p_reason),
      auth.uid()
    );
  END IF;

  IF v_tx.tx_type IN ('SUPPLIER_RETURN', 'SCRAP_BARTER_OUT') AND v_tx.warehouse_id IS NOT NULL THEN
    FOR v_line IN
      SELECT * FROM public.supplier_transaction_lines
      WHERE supplier_transaction_id = v_tx.id
    LOOP
      INSERT INTO public.stock_movements (
        organization_id, warehouse_id, product_id, movement_type, quantity,
        unit_cost_allocated, source_doc_type, source_doc_id, created_by
      ) VALUES (
        v_tx.organization_id, v_tx.warehouse_id, v_line.product_id,
        'ADJUSTMENT_ADD', v_line.quantity,
        v_line.unit_price, 'SUPPLIER_TX_REVERSAL', v_tx.id, auth.uid()
      );
    END LOOP;
  END IF;

  INSERT INTO public.audit_logs (
    organization_id, user_id, action, entity_name, entity_id, old_values, new_values
  ) VALUES (
    v_tx.organization_id, auth.uid(), 'CANCEL_SUPPLIER_TRANSACTION', 'supplier_transactions', v_tx.id,
    jsonb_build_object('status', 'ACTIVE', 'tx_type', v_tx.tx_type, 'amount', v_tx.total_amount),
    jsonb_build_object('status', 'CANCELLED', 'reason', btrim(p_reason), 'tx_number', v_tx.tx_number)
  );

  RETURN jsonb_build_object('success', true, 'transactionId', v_tx.id, 'reversedAmount', v_tx.total_amount);
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_cancel_supplier_transaction(UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_cancel_supplier_transaction(UUID, TEXT) TO authenticated;

CREATE INDEX IF NOT EXISTS idx_expenses_status_org ON public.expenses(status, organization_id);
CREATE INDEX IF NOT EXISTS idx_supplier_transactions_status_org ON public.supplier_transactions(status, organization_id);
