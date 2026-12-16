CREATE OR REPLACE FUNCTION public.rpc_review_receipt_transfer(
  p_receipt_id UUID,
  p_reviewed_by UUID,
  p_decision TEXT,
  p_review_note TEXT DEFAULT NULL
) RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_receipt RECORD;
  v_part RECORD;
BEGIN
  IF auth.uid() IS NULL OR auth.uid() <> p_reviewed_by THEN
    RAISE EXCEPTION 'يجب تسجيل الدخول لمراجعة التحويل';
  END IF;
  IF p_decision NOT IN ('APPROVED', 'REJECTED') THEN
    RAISE EXCEPTION 'قرار المراجعة غير صالح';
  END IF;
  IF NOT public.user_has_permission('finance_verify_transfers')
     AND NOT public.user_has_permission('finance_receipt') THEN
    RAISE EXCEPTION 'ليس لديك صلاحية اعتماد التحويلات';
  END IF;

  SELECT * INTO v_receipt
  FROM public.receipts
  WHERE id = p_receipt_id
    AND organization_id = (SELECT organization_id FROM public.profiles WHERE id = auth.uid())
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'الإيصال غير موجود'; END IF;
  IF v_receipt.verification_status <> 'PENDING_REVIEW' THEN
    RAISE EXCEPTION 'تمت مراجعة هذا الإيصال مسبقاً';
  END IF;
  IF EXISTS (SELECT 1 FROM public.receipt_payment_splits WHERE receipt_id = v_receipt.id)
     AND abs((SELECT sum(amount) FROM public.receipt_payment_splits WHERE receipt_id = v_receipt.id) - v_receipt.amount) > 0.01 THEN
    RAISE EXCEPTION 'مجموع وسائل الدفع لا يطابق إجمالي الإيصال';
  END IF;

  UPDATE public.receipts
  SET verification_status = p_decision,
      verified_by = p_reviewed_by,
      verified_at = now(),
      notes = CASE
        WHEN NULLIF(trim(p_review_note), '') IS NULL THEN notes
        ELSE concat_ws(' | ', notes, 'مراجعة: ' || trim(p_review_note))
      END
  WHERE id = v_receipt.id;

  IF p_decision = 'APPROVED' THEN
    IF EXISTS (SELECT 1 FROM public.receipt_payment_splits WHERE receipt_id = v_receipt.id) THEN
      FOR v_part IN
        SELECT cashbox_id, amount
        FROM public.receipt_payment_splits
        WHERE receipt_id = v_receipt.id
      LOOP
        UPDATE public.cashboxes
        SET current_balance = current_balance + v_part.amount
        WHERE id = v_part.cashbox_id AND organization_id = v_receipt.organization_id;
        IF NOT FOUND THEN RAISE EXCEPTION 'خزينة التحويل غير موجودة في المؤسسة'; END IF;

        INSERT INTO public.cash_movements (
          organization_id, cashbox_id, movement_type, amount,
          source_doc_type, source_doc_id, notes, created_by
        ) VALUES (
          v_receipt.organization_id, v_part.cashbox_id, 'RECEIPT', v_part.amount,
          'RECEIPT_VOUCHER', v_receipt.id,
          COALESCE(v_receipt.notes, 'تحصيل بسند رقم ' || v_receipt.receipt_number), p_reviewed_by
        );
      END LOOP;
    ELSE
      UPDATE public.cashboxes
      SET current_balance = current_balance + v_receipt.amount
      WHERE id = v_receipt.cashbox_id AND organization_id = v_receipt.organization_id;
      IF NOT FOUND THEN RAISE EXCEPTION 'الخزينة غير موجودة في المؤسسة'; END IF;

      INSERT INTO public.cash_movements (
        organization_id, cashbox_id, movement_type, amount,
        source_doc_type, source_doc_id, notes, created_by
      ) VALUES (
        v_receipt.organization_id, v_receipt.cashbox_id, 'RECEIPT', v_receipt.amount,
        'RECEIPT_VOUCHER', v_receipt.id,
        COALESCE(v_receipt.notes, 'تحصيل بسند رقم ' || v_receipt.receipt_number), p_reviewed_by
      );
    END IF;

    IF v_receipt.reservation_id IS NOT NULL THEN
      UPDATE public.reservations
      SET paid_amount = paid_amount + v_receipt.amount, updated_at = now()
      WHERE id = v_receipt.reservation_id AND organization_id = v_receipt.organization_id;
      IF NOT FOUND THEN RAISE EXCEPTION 'الحجز المرتبط غير موجود'; END IF;
    END IF;

    IF v_receipt.sales_invoice_id IS NOT NULL THEN
      UPDATE public.sales_invoices
      SET paid_amount = paid_amount + v_receipt.amount, updated_at = now()
      WHERE id = v_receipt.sales_invoice_id AND organization_id = v_receipt.organization_id;
      IF NOT FOUND THEN RAISE EXCEPTION 'فاتورة البيع المرتبطة غير موجودة'; END IF;
    END IF;

    IF v_receipt.customer_id IS NOT NULL THEN
      UPDATE public.customers
      SET current_balance = current_balance - v_receipt.amount, updated_at = now()
      WHERE id = v_receipt.customer_id AND organization_id = v_receipt.organization_id;
      IF NOT FOUND THEN RAISE EXCEPTION 'العميل المرتبط غير موجود'; END IF;
    END IF;
  END IF;

  INSERT INTO public.audit_logs (organization_id, user_id, action, entity_name, entity_id, new_values)
  VALUES (
    v_receipt.organization_id, p_reviewed_by, 'RECEIPT_VERIFY_' || p_decision,
    'receipts', v_receipt.id,
    jsonb_build_object('receipt_number', v_receipt.receipt_number, 'amount', v_receipt.amount, 'review_note', p_review_note)
  );

  RETURN jsonb_build_object('success', true, 'receipt_id', v_receipt.id, 'decision', p_decision);
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_review_receipt_transfer(UUID, UUID, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_review_receipt_transfer(UUID, UUID, TEXT, TEXT) TO authenticated;