-- Round 29: Enforce strict cashbox non-negative withdrawal guards (Item 19)

-- 1. Trigger preventing any cashbox from going negative (or deeper into negative) on outflows
CREATE OR REPLACE FUNCTION public.prevent_negative_cashbox_withdrawal()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public', 'pg_temp'
AS $$
BEGIN
  IF COALESCE(NEW.current_balance, 0) < 0
     AND COALESCE(NEW.current_balance, 0) < COALESCE(OLD.current_balance, 0) THEN
    RAISE EXCEPTION 'رصيد الخزينة/البنك "%" المتاح (%) لا يكفي لإتمام عملية الصرف؛ لا يمكن أن يقل رصيد الخزينة عن الصفر.',
      COALESCE(NEW.name_ar, 'الخزينة'),
      ROUND(COALESCE(OLD.current_balance, 0), 2);
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_prevent_negative_cashbox_withdrawal ON public.cashboxes;
CREATE TRIGGER trg_prevent_negative_cashbox_withdrawal
  BEFORE UPDATE OF current_balance ON public.cashboxes
  FOR EACH ROW
  EXECUTE FUNCTION public.prevent_negative_cashbox_withdrawal();

-- 2. rpc_create_supplier_transaction_core: check cashbox balance before ADVANCE_PAYMENT
CREATE OR REPLACE FUNCTION public.rpc_create_supplier_transaction_core(
  p_org_id uuid,
  p_supplier_id uuid,
  p_warehouse_id uuid,
  p_cashbox_id uuid,
  p_tx_type character varying,
  p_tx_date date,
  p_amount numeric,
  p_notes text,
  p_lines jsonb,
  p_created_by uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_tx_id UUID;
  v_tx_num VARCHAR;
  v_total NUMERIC(15,2) := COALESCE(p_amount, 0);
  v_item JSONB;
  v_prod RECORD;
  v_cashbox RECORD;
  v_line_amt NUMERIC(15,2);
  v_doc_at TIMESTAMPTZ;
BEGIN
  IF auth.uid() IS NULL OR auth.uid() <> p_created_by THEN
    RAISE EXCEPTION 'يجب المصادقة لتنفيذ حركة المورد';
  END IF;

  v_doc_at := (p_tx_date::timestamp + time '12:00:00') AT TIME ZONE 'Africa/Cairo';

  IF jsonb_array_length(COALESCE(p_lines, '[]'::jsonb)) > 0 THEN
    v_total := 0;
    FOR v_item IN SELECT * FROM jsonb_array_elements(p_lines) LOOP
      v_total := v_total + ((v_item->>'quantity')::NUMERIC(15,3) * (v_item->>'unit_price')::NUMERIC(15,2));
    END LOOP;
  END IF;

  IF p_tx_type = 'ADVANCE_PAYMENT' AND v_total > 0 THEN
    IF p_cashbox_id IS NULL THEN
      RAISE EXCEPTION 'يجب اختيار الخزينة أو البنك لصرف الدفعة المقدمة.';
    END IF;
    SELECT * INTO v_cashbox FROM public.cashboxes
    WHERE id = p_cashbox_id AND organization_id = p_org_id FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'الخزينة أو البنك المحدد غير موجود بالمؤسسة الحالية.';
    END IF;
    IF COALESCE(v_cashbox.current_balance, 0) < v_total THEN
      RAISE EXCEPTION 'رصيد "%" المتاح (%) لا يكفي لصرف الدفعة المقدمة (%).',
        v_cashbox.name_ar, ROUND(COALESCE(v_cashbox.current_balance, 0), 2), ROUND(v_total, 2);
    END IF;
  END IF;

  v_tx_num := public.get_next_document_number(p_org_id, 'SUPTX', 'SUP');

  INSERT INTO public.supplier_transactions (
    organization_id, supplier_id, warehouse_id, cashbox_id, tx_number, tx_type, tx_date, total_amount, notes, status, created_by
  ) VALUES (
    p_org_id, p_supplier_id, p_warehouse_id, p_cashbox_id, v_tx_num, p_tx_type, p_tx_date, v_total, p_notes, 'APPROVED', p_created_by
  ) RETURNING id INTO v_tx_id;

  IF jsonb_array_length(COALESCE(p_lines, '[]'::jsonb)) > 0 THEN
    FOR v_item IN SELECT * FROM jsonb_array_elements(p_lines) LOOP
      SELECT id, name_ar INTO v_prod FROM public.products WHERE id = (v_item->>'product_id')::UUID;
      v_line_amt := (v_item->>'quantity')::NUMERIC(15,3) * (v_item->>'unit_price')::NUMERIC(15,2);

      INSERT INTO public.supplier_transaction_lines (
        supplier_transaction_id, product_id, product_name_snap, quantity, unit_id, unit_price, total_line_amount
      ) VALUES (
        v_tx_id, v_prod.id, COALESCE(v_item->>'product_name_snap', v_prod.name_ar),
        (v_item->>'quantity')::NUMERIC(15,3), (v_item->>'unit_id')::UUID, (v_item->>'unit_price')::NUMERIC(15,2), v_line_amt
      );

      IF p_warehouse_id IS NOT NULL AND p_tx_type IN ('SUPPLIER_RETURN', 'SCRAP_BARTER_OUT') THEN
        INSERT INTO public.stock_movements (
          organization_id, warehouse_id, product_id, movement_type, quantity, unit_cost_allocated, source_doc_type, source_doc_id, movement_at, created_by
        ) VALUES (
          p_org_id, p_warehouse_id, v_prod.id,
          CASE WHEN p_tx_type = 'SCRAP_BARTER_OUT' THEN 'SCRAP_ISSUE'::public.movement_type_enum ELSE 'SUPPLIER_RETURN'::public.movement_type_enum END,
          -(v_item->>'quantity')::NUMERIC(15,3), (v_item->>'unit_price')::NUMERIC(15,2),
          'SUPPLIER_TX', v_tx_id, v_doc_at, p_created_by
        );
      END IF;
    END LOOP;
  END IF;

  IF p_tx_type = 'ADVANCE_PAYMENT' AND p_cashbox_id IS NOT NULL AND v_total > 0 THEN
    INSERT INTO public.cash_movements (organization_id, cashbox_id, movement_type, amount, source_doc_type, source_doc_id, notes, created_by)
    VALUES (p_org_id, p_cashbox_id, 'PAYMENT', v_total, 'SUPPLIER_ADVANCE', v_tx_id, COALESCE(p_notes, 'دفعة مقدمة للمورد ' || v_tx_num), p_created_by);
    UPDATE public.cashboxes SET current_balance = current_balance - v_total WHERE id = p_cashbox_id;
  ELSIF p_tx_type = 'SUPPLIER_REFUND' AND p_cashbox_id IS NOT NULL AND v_total > 0 THEN
    INSERT INTO public.cash_movements (organization_id, cashbox_id, movement_type, amount, source_doc_type, source_doc_id, notes, created_by)
    VALUES (p_org_id, p_cashbox_id, 'RECEIPT', v_total, 'SUPPLIER_REFUND', v_tx_id, COALESCE(p_notes, 'استرداد مبلغ من المورد ' || v_tx_num), p_created_by);
    UPDATE public.cashboxes SET current_balance = current_balance + v_total WHERE id = p_cashbox_id;
  END IF;

  UPDATE public.suppliers
  SET current_balance = current_balance + CASE WHEN p_tx_type = 'SUPPLIER_REFUND' THEN v_total ELSE -v_total END,
      updated_at = now()
  WHERE id = p_supplier_id;

  INSERT INTO public.audit_logs (organization_id, user_id, action, entity_name, entity_id, new_values)
  VALUES (p_org_id, p_created_by, 'SUPPLIER_' || p_tx_type, 'supplier_transactions', v_tx_id,
    jsonb_build_object('tx_number', v_tx_num, 'supplier_id', p_supplier_id, 'amount', v_total));

  RETURN jsonb_build_object('success', true, 'id', v_tx_id, 'tx_number', v_tx_num, 'total_amount', v_total);
END;
$$;

-- 3. rpc_cancel_supplier_transaction: check cashbox balance if reversing SUPPLIER_REFUND
CREATE OR REPLACE FUNCTION public.rpc_cancel_supplier_transaction(p_tx_id uuid, p_reason text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_profile RECORD;
  v_tx RECORD;
  v_cashbox RECORD;
  v_line RECORD;
  v_doc_at TIMESTAMPTZ;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'يجب تسجيل الدخول أولاً'; END IF;
  IF trim(COALESCE(p_reason, '')) = '' THEN RAISE EXCEPTION 'سبب إلغاء حركة المورد مطلوب'; END IF;

  SELECT * INTO v_profile FROM public.profiles WHERE id = auth.uid() AND is_active = true;
  IF v_profile.id IS NULL THEN RAISE EXCEPTION 'حساب الموظف غير موجود أو غير نشط'; END IF;
  IF v_profile.role_code <> 'ADMIN' AND NOT public.user_has_any_permission(ARRAY['purchases_create', 'finance_payment']) THEN
    RAISE EXCEPTION 'ليس لديك صلاحية إلغاء حركات الموردين';
  END IF;

  SELECT * INTO v_tx FROM public.supplier_transactions WHERE id = p_tx_id FOR UPDATE;
  IF NOT FOUND OR v_tx.organization_id <> v_profile.organization_id THEN
    RAISE EXCEPTION 'حركة المورد غير موجودة بالمؤسسة الحالية';
  END IF;
  IF v_tx.status = 'CANCELLED' THEN
    RAISE EXCEPTION 'حركة المورد ملغاة مسبقاً';
  END IF;

  IF v_tx.tx_type = 'SUPPLIER_REFUND' AND v_tx.cashbox_id IS NOT NULL AND v_tx.total_amount > 0 THEN
    SELECT * INTO v_cashbox FROM public.cashboxes WHERE id = v_tx.cashbox_id FOR UPDATE;
    IF FOUND AND COALESCE(v_cashbox.current_balance, 0) < v_tx.total_amount THEN
      RAISE EXCEPTION 'رصيد "%" المتاح (%) لا يكفي لعكس استرداد المورد (%).',
        v_cashbox.name_ar, ROUND(COALESCE(v_cashbox.current_balance, 0), 2), ROUND(v_tx.total_amount, 2);
    END IF;
  END IF;

  v_doc_at := (v_tx.tx_date::timestamp + time '12:00:00') AT TIME ZONE 'Africa/Cairo';

  UPDATE public.suppliers
  SET current_balance = current_balance + CASE WHEN v_tx.tx_type = 'SUPPLIER_REFUND' THEN -v_tx.total_amount ELSE v_tx.total_amount END,
      updated_at = now()
  WHERE id = v_tx.supplier_id;

  IF v_tx.tx_type = 'ADVANCE_PAYMENT' AND v_tx.cashbox_id IS NOT NULL AND v_tx.total_amount > 0 THEN
    INSERT INTO public.cash_movements (organization_id, cashbox_id, movement_type, amount, source_doc_type, source_doc_id, notes, created_by)
    VALUES (v_tx.organization_id, v_tx.cashbox_id, 'RECEIPT', v_tx.total_amount, 'SUPPLIER_TX_REVERSAL', v_tx.id, 'عكس دفعة مقدمة للمورد ' || v_tx.tx_number || ': ' || btrim(p_reason), auth.uid());
    UPDATE public.cashboxes SET current_balance = current_balance + v_tx.total_amount WHERE id = v_tx.cashbox_id;
  ELSIF v_tx.tx_type = 'SUPPLIER_REFUND' AND v_tx.cashbox_id IS NOT NULL AND v_tx.total_amount > 0 THEN
    INSERT INTO public.cash_movements (organization_id, cashbox_id, movement_type, amount, source_doc_type, source_doc_id, notes, created_by)
    VALUES (v_tx.organization_id, v_tx.cashbox_id, 'PAYMENT', v_tx.total_amount, 'SUPPLIER_TX_REVERSAL', v_tx.id, 'عكس استرداد من المورد ' || v_tx.tx_number || ': ' || btrim(p_reason), auth.uid());
    UPDATE public.cashboxes SET current_balance = current_balance - v_tx.total_amount WHERE id = v_tx.cashbox_id;
  END IF;

  IF v_tx.warehouse_id IS NOT NULL AND v_tx.tx_type IN ('SUPPLIER_RETURN', 'SCRAP_BARTER_OUT') THEN
    FOR v_line IN SELECT * FROM public.supplier_transaction_lines WHERE supplier_transaction_id = v_tx.id LOOP
      INSERT INTO public.stock_movements (
        organization_id, warehouse_id, product_id, movement_type, quantity, unit_cost_allocated, source_doc_type, source_doc_id, movement_at, created_by
      ) VALUES (
        v_tx.organization_id, v_tx.warehouse_id, v_line.product_id, 'ADJUSTMENT_ADD',
        v_line.quantity, v_line.unit_price, 'SUPPLIER_TX_REVERSAL', v_tx.id, v_doc_at, auth.uid()
      );
    END LOOP;
  END IF;

  UPDATE public.supplier_transactions
  SET status = 'CANCELLED', cancelled_at = now(), cancelled_by = auth.uid(), cancellation_reason = btrim(p_reason)
  WHERE id = p_tx_id;

  INSERT INTO public.audit_logs (organization_id, user_id, action, entity_name, entity_id, new_values)
  VALUES (v_tx.organization_id, auth.uid(), 'CANCEL_SUPPLIER_TX', 'supplier_transactions', v_tx.id,
    jsonb_build_object('tx_number', v_tx.tx_number, 'reason', btrim(p_reason)));

  RETURN jsonb_build_object('success', true, 'tx_id', v_tx.id, 'status', 'CANCELLED');
END;
$$;

-- 4. rpc_process_sales_return_core: check cashbox balance before CASH refund
CREATE OR REPLACE FUNCTION public.rpc_process_sales_return_core(
  p_original_invoice_id uuid,
  p_return_date date,
  p_reason text,
  p_refund_method character varying,
  p_cashbox_id uuid,
  p_approved_by uuid,
  p_lines jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_inv RECORD;
  v_cashbox RECORD;
  v_item JSONB;
  v_orig_line RECORD;
  v_scrap_warehouse_id UUID;
  v_target_wh_id UUID;
  v_return_id UUID;
  v_return_num VARCHAR;
  v_already_returned NUMERIC(15,3);
  v_unit_historical_cost NUMERIC(15,4);
  v_line_net_refund NUMERIC(15,2);
  v_line_vat_refund NUMERIC(15,2);
  v_line_refund NUMERIC(15,2);
  v_total_net_refund NUMERIC(15,2) := 0.00;
  v_total_vat_refund NUMERIC(15,2) := 0.00;
  v_total_refund NUMERIC(15,2) := 0.00;
  v_item_returned_qty NUMERIC(15,3);
  v_item_is_damaged BOOLEAN;
  v_doc_at TIMESTAMPTZ;
  v_base_returned NUMERIC(15,3);
BEGIN
  SELECT * INTO v_inv FROM public.sales_invoices WHERE id = p_original_invoice_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'فاتورة المبيعات الأصلية غير موجودة برقم: %', p_original_invoice_id; END IF;
  IF v_inv.status != 'APPROVED' THEN RAISE EXCEPTION 'لا يمكن عمل مرتجع إلا على فاتورة مبيعات معتمدة (الحالة الحالية: %)', v_inv.status; END IF;

  IF p_refund_method = 'CASH' THEN
    IF p_cashbox_id IS NULL THEN RAISE EXCEPTION 'يجب تحديد الخزينة لصرف المرتجع النقدي'; END IF;
    SELECT * INTO v_cashbox FROM public.cashboxes WHERE id = p_cashbox_id AND organization_id = v_inv.organization_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'الخزينة المحددة غير موجودة بالمؤسسة الحالية.'; END IF;
  END IF;

  v_doc_at := (p_return_date::timestamp + time '12:00:00') AT TIME ZONE 'Africa/Cairo';

  SELECT id INTO v_scrap_warehouse_id FROM public.warehouses
  WHERE organization_id = v_inv.organization_id AND is_scrap_yard = true AND is_active = true LIMIT 1;

  v_return_num := public.get_next_document_number(v_inv.organization_id, 'RET', 'RET');

  INSERT INTO public.sales_returns (
    organization_id, original_invoice_id, return_number, return_date,
    total_refund_amount, net_refund_amount, vat_refund_amount, reason, approved_by
  ) VALUES (
    v_inv.organization_id, v_inv.id, v_return_num, p_return_date,
    0.00, 0.00, 0.00, p_reason, p_approved_by
  ) RETURNING id INTO v_return_id;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_lines)
  LOOP
    v_item_returned_qty := (v_item->>'returned_qty')::NUMERIC(15,3);
    v_item_is_damaged := COALESCE((v_item->>'is_damaged')::BOOLEAN, false);
    IF v_item_returned_qty <= 0 THEN RAISE EXCEPTION 'كمية المرتجع يجب أن تكون أكبر من الصفر'; END IF;

    SELECT * INTO v_orig_line FROM public.sales_invoice_lines
    WHERE id = (v_item->>'original_line_id')::UUID AND sales_invoice_id = p_original_invoice_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'بند الفاتورة الأصلي غير موجود: %', (v_item->>'original_line_id'); END IF;

    SELECT COALESCE(SUM(returned_quantity), 0) INTO v_already_returned
    FROM public.sales_return_lines
    WHERE original_line_id = v_orig_line.id AND reversal_of_line_id IS NULL;

    IF (v_already_returned + v_item_returned_qty) > v_orig_line.entered_quantity THEN
      RAISE EXCEPTION 'الكمية المرتجعة الإجمالية (%) تتجاوز الكمية المباعة الأصلية (%) للصنف: %',
        (v_already_returned + v_item_returned_qty), v_orig_line.entered_quantity, v_orig_line.product_name_snap;
    END IF;

    IF v_orig_line.entered_quantity > 0 THEN
      v_unit_historical_cost := v_orig_line.historical_cogs / v_orig_line.entered_quantity;
      v_line_net_refund := ROUND(v_item_returned_qty * v_orig_line.total_line_amount / v_orig_line.entered_quantity, 2);
      v_line_vat_refund := ROUND(v_item_returned_qty * v_orig_line.vat_amount / v_orig_line.entered_quantity, 2);
    ELSE
      RAISE EXCEPTION 'الكمية الأصلية للصنف غير صالحة: %', v_orig_line.product_name_snap;
    END IF;

    v_line_refund := v_line_net_refund + v_line_vat_refund;
    v_total_net_refund := v_total_net_refund + v_line_net_refund;
    v_total_vat_refund := v_total_vat_refund + v_line_vat_refund;
    v_total_refund := v_total_refund + v_line_refund;

    IF v_item_is_damaged THEN
      IF v_scrap_warehouse_id IS NULL THEN
        RAISE EXCEPTION 'لا يوجد مخزن توالف/سكراب مسجل بالمؤسسة لإيداع البضاعة التالفة';
      END IF;
      v_target_wh_id := v_scrap_warehouse_id;
    ELSE
      v_target_wh_id := v_inv.warehouse_id;
    END IF;

    INSERT INTO public.sales_return_lines (
      sales_return_id, original_line_id, product_id, returned_quantity, unit_id, is_damaged,
      target_warehouse_id, historical_unit_cost, total_refund, net_refund_amount, vat_refund_amount
    ) VALUES (
      v_return_id, v_orig_line.id, v_orig_line.product_id, v_item_returned_qty, v_orig_line.entered_unit_id,
      v_item_is_damaged, v_target_wh_id, v_unit_historical_cost, v_line_refund, v_line_net_refund, v_line_vat_refund
    );

    INSERT INTO public.stock_movements (
      organization_id, warehouse_id, product_id, product_size_id, size_label_snap, movement_type, quantity,
      unit_cost_allocated, source_doc_type, source_doc_id, movement_at, created_by
    ) VALUES (
      v_inv.organization_id, v_target_wh_id, v_orig_line.product_id,
      v_orig_line.product_size_id, v_orig_line.size_label_snap,
      'SALES_RETURN', v_item_returned_qty,
      v_unit_historical_cost, 'SALES_RETURN', v_return_id, v_doc_at, p_approved_by
    );

    v_base_returned := ROUND(v_item_returned_qty * COALESCE(v_orig_line.conversion_factor, 1), 3);
    IF NOT v_item_is_damaged AND v_orig_line.product_size_id IS NOT NULL THEN
      UPDATE public.product_sizes
      SET stock_qty = stock_qty + v_base_returned, updated_at = now()
      WHERE id = v_orig_line.product_size_id;
    END IF;

    IF NOT v_item_is_damaged THEN
      INSERT INTO public.inventory_cost_layers (
        organization_id, warehouse_id, product_id, initial_qty, remaining_qty,
        purchase_unit_price, landed_cost_unit, total_unit_cost, is_exhausted, received_at
      ) VALUES (
        v_inv.organization_id, v_target_wh_id, v_orig_line.product_id, v_base_returned, v_base_returned,
        v_unit_historical_cost, 0.0000, v_unit_historical_cost, false, transaction_timestamp()
      );
    END IF;
  END LOOP;

  UPDATE public.sales_returns
  SET total_refund_amount = v_total_refund, net_refund_amount = v_total_net_refund, vat_refund_amount = v_total_vat_refund
  WHERE id = v_return_id;

  IF p_refund_method = 'CREDIT' THEN
    IF v_inv.customer_id IS NOT NULL THEN
      UPDATE public.customers
      SET current_balance = current_balance - v_total_refund, updated_at = now()
      WHERE id = v_inv.customer_id;
    END IF;
  ELSIF p_refund_method = 'CASH' THEN
    IF COALESCE(v_cashbox.current_balance, 0) < v_total_refund THEN
      RAISE EXCEPTION 'رصيد "%" المتاح (%) لا يكفي لرد قيمة المرتجع نقداً (%).',
        v_cashbox.name_ar, ROUND(COALESCE(v_cashbox.current_balance, 0), 2), ROUND(v_total_refund, 2);
    END IF;
    INSERT INTO public.cash_movements (
      organization_id, cashbox_id, movement_type, amount, source_doc_type, source_doc_id, notes, created_by
    ) VALUES (
      v_inv.organization_id, p_cashbox_id, 'PAYMENT', v_total_refund, 'SALES_RETURN', v_return_id,
      'رد نقدي لمرتجع مبيعات رقم ' || v_return_num || ' عن فاتورة ' || v_inv.invoice_number, p_approved_by
    );
    UPDATE public.cashboxes SET current_balance = current_balance - v_total_refund WHERE id = p_cashbox_id;
  END IF;

  INSERT INTO public.audit_logs (organization_id, user_id, action, entity_name, entity_id, new_values)
  VALUES (
    v_inv.organization_id, p_approved_by, 'SALES_RETURN', 'sales_returns', v_return_id,
    jsonb_build_object('return_number', v_return_num, 'original_invoice_number', v_inv.invoice_number,
      'total_refund_amount', v_total_refund, 'net_refund_amount', v_total_net_refund,
      'vat_refund_amount', v_total_vat_refund, 'refund_method', p_refund_method)
  );

  RETURN jsonb_build_object('success', true, 'return_id', v_return_id, 'return_number', v_return_num,
    'total_refund_amount', v_total_refund, 'net_refund_amount', v_total_net_refund, 'vat_refund_amount', v_total_vat_refund);
END;
$$;

-- 5. rpc_cancel_reservation: check cashbox balance before REFUND_CASH
CREATE OR REPLACE FUNCTION public.rpc_cancel_reservation(
  p_reservation_id uuid,
  p_reason text,
  p_refund_mode character varying,
  p_cashbox_id uuid DEFAULT NULL::uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_profile RECORD;
  v_res RECORD;
  v_cashbox RECORD;
  v_paid NUMERIC(15,2);
  v_target_cashbox_id UUID;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'يجب تسجيل الدخول لإلغاء الحجز'; END IF;
  IF trim(COALESCE(p_reason, '')) = '' THEN RAISE EXCEPTION 'سبب إلغاء الحجز مطلوب'; END IF;

  SELECT * INTO v_profile FROM public.profiles WHERE id = auth.uid() AND is_active = true;
  IF v_profile.id IS NULL THEN RAISE EXCEPTION 'حساب الموظف غير موجود أو غير نشط'; END IF;
  IF v_profile.role_code <> 'ADMIN' AND NOT public.user_has_permission('sales_cancel') THEN
    RAISE EXCEPTION 'ليس لديك صلاحية إلغاء الحجوزات';
  END IF;

  SELECT * INTO v_res FROM public.reservations WHERE id = p_reservation_id AND organization_id = v_profile.organization_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'الحجز غير موجود بالمؤسسة الحالية'; END IF;
  IF v_res.status = 'CANCELLED' THEN RAISE EXCEPTION 'الحجز ملغى بالفعل'; END IF;
  IF v_res.status = 'COMPLETED' THEN RAISE EXCEPTION 'لا يمكن إلغاء حجز مكتمل الصرف بالكامل'; END IF;

  v_paid := COALESCE(v_res.paid_amount, 0);

  IF v_paid > 0 AND p_refund_mode = 'REFUND_CASH' THEN
    v_target_cashbox_id := p_cashbox_id;
    IF v_target_cashbox_id IS NULL THEN
      SELECT cashbox_id INTO v_target_cashbox_id FROM public.receipts
      WHERE reservation_id = v_res.id AND verification_status = 'APPROVED' ORDER BY created_at DESC LIMIT 1;
    END IF;
    IF v_target_cashbox_id IS NULL THEN
      SELECT id INTO v_target_cashbox_id FROM public.cashboxes
      WHERE organization_id = v_res.organization_id AND type = 'CASH' AND is_active = true LIMIT 1;
    END IF;
    IF v_target_cashbox_id IS NULL THEN RAISE EXCEPTION 'لا توجد خزينة نشطة لرد عربون الحجز نقداً'; END IF;

    SELECT * INTO v_cashbox FROM public.cashboxes
    WHERE id = v_target_cashbox_id AND organization_id = v_res.organization_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'الخزينة المحددة غير موجودة بالمؤسسة الحالية.'; END IF;
    IF COALESCE(v_cashbox.current_balance, 0) < v_paid THEN
      RAISE EXCEPTION 'رصيد "%" المتاح (%) لا يكفي لرد عربون الحجز نقداً (%).',
        v_cashbox.name_ar, ROUND(COALESCE(v_cashbox.current_balance, 0), 2), ROUND(v_paid, 2);
    END IF;

    INSERT INTO public.cash_movements (organization_id, cashbox_id, movement_type, amount, source_doc_type, source_doc_id, notes, created_by)
    VALUES (v_res.organization_id, v_target_cashbox_id, 'PAYMENT', v_paid, 'RESERVATION_REFUND', v_res.id, 'رد عربون حجز ملغى رقم ' || v_res.reservation_number || ': ' || btrim(p_reason), auth.uid());

    UPDATE public.cashboxes SET current_balance = current_balance - v_paid WHERE id = v_target_cashbox_id;

    IF v_res.customer_id IS NOT NULL THEN
      UPDATE public.customers SET current_balance = current_balance + v_paid, updated_at = now() WHERE id = v_res.customer_id;
    END IF;
  ELSIF v_paid > 0 AND p_refund_mode = 'CREDIT_CUSTOMER' THEN
    NULL;
  END IF;

  UPDATE public.reservations
  SET status = 'CANCELLED', cancel_reason = btrim(p_reason), cancelled_by = auth.uid(),
      cancelled_at = now(), refund_mode = p_refund_mode, updated_at = now()
  WHERE id = p_reservation_id;

  INSERT INTO public.audit_logs (organization_id, user_id, action, entity_name, entity_id, new_values)
  VALUES (v_res.organization_id, auth.uid(), 'CANCEL_RESERVATION', 'reservations', p_reservation_id,
    jsonb_build_object('reservation_number', v_res.reservation_number, 'reason', btrim(p_reason), 'refund_mode', p_refund_mode, 'refunded_amount', v_paid));

  RETURN jsonb_build_object('success', true, 'reservation_id', p_reservation_id, 'status', 'CANCELLED');
END;
$$;

-- 6. rpc_record_employee_ledger: check cashbox balance for ADVANCE & SETTLEMENT
CREATE OR REPLACE FUNCTION public.rpc_record_employee_ledger(
  p_org_id uuid,
  p_employee_id uuid,
  p_entry_date date,
  p_entry_type character varying,
  p_amount numeric,
  p_cashbox_id uuid DEFAULT NULL::uuid,
  p_reference_doc_type character varying DEFAULT NULL::character varying,
  p_reference_doc_id uuid DEFAULT NULL::uuid,
  p_notes text DEFAULT NULL::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_actor RECORD;
  v_emp RECORD;
  v_cashbox RECORD;
  v_signed NUMERIC(15,2);
  v_entry_id UUID;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'يجب تسجيل الدخول أولاً'; END IF;
  SELECT * INTO v_actor FROM public.profiles WHERE id = auth.uid() AND is_active = true;
  IF v_actor.id IS NULL OR v_actor.organization_id <> p_org_id THEN RAISE EXCEPTION 'المستخدم غير مصرح له'; END IF;
  IF v_actor.role_code <> 'ADMIN' AND NOT public.user_has_any_permission(ARRAY['finance_payment', 'admin_manage_users']) THEN
    RAISE EXCEPTION 'ليس لديك صلاحية تسجيل حركات حسابات الموظفين';
  END IF;

  SELECT * INTO v_emp FROM public.profiles WHERE id = p_employee_id AND organization_id = p_org_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'الموظف غير موجود بالمؤسسة الحالية'; END IF;
  IF p_entry_type NOT IN ('SALARY', 'ADVANCE', 'COMMISSION', 'DEDUCTION', 'SETTLEMENT') OR COALESCE(p_amount, 0) <= 0 THEN
    RAISE EXCEPTION 'نوع الحركة أو المبلغ غير صحيح';
  END IF;

  IF p_entry_type IN ('ADVANCE', 'SETTLEMENT') THEN
    IF p_cashbox_id IS NULL THEN
      RAISE EXCEPTION 'يجب اختيار الخزينة أو البنك عند صرف سلفة أو تسوية مستحقات.';
    END IF;
    SELECT * INTO v_cashbox FROM public.cashboxes WHERE id = p_cashbox_id AND organization_id = p_org_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'الخزينة أو البنك المحدد غير موجود بالمؤسسة الحالية.'; END IF;
    IF COALESCE(v_cashbox.current_balance, 0) < p_amount THEN
      RAISE EXCEPTION 'رصيد "%" المتاح (%) لا يكفي لصرف المبلغ (%).',
        v_cashbox.name_ar, ROUND(COALESCE(v_cashbox.current_balance, 0), 2), ROUND(p_amount, 2);
    END IF;
  END IF;

  v_signed := CASE WHEN p_entry_type IN ('SALARY', 'COMMISSION') THEN p_amount ELSE -p_amount END;

  INSERT INTO public.employee_ledger_entries (
    organization_id, employee_id, entry_date, entry_type, amount, signed_amount,
    cashbox_id, reference_doc_type, reference_doc_id, notes, created_by
  ) VALUES (
    p_org_id, p_employee_id, p_entry_date, p_entry_type, p_amount, v_signed,
    p_cashbox_id, p_reference_doc_type, p_reference_doc_id, NULLIF(btrim(COALESCE(p_notes, '')), ''), auth.uid()
  ) RETURNING id INTO v_entry_id;

  UPDATE public.profiles SET current_balance = current_balance + v_signed WHERE id = p_employee_id;

  IF p_entry_type IN ('ADVANCE', 'SETTLEMENT') AND p_cashbox_id IS NOT NULL THEN
    INSERT INTO public.cash_movements (organization_id, cashbox_id, movement_type, amount, source_doc_type, source_doc_id, notes, created_by)
    VALUES (
      p_org_id, p_cashbox_id, 'PAYMENT', p_amount,
      CASE WHEN p_entry_type = 'ADVANCE' THEN 'EMPLOYEE_ADVANCE' ELSE 'EMPLOYEE_SETTLEMENT' END,
      v_entry_id,
      COALESCE(NULLIF(btrim(COALESCE(p_notes, '')), ''), CASE WHEN p_entry_type = 'ADVANCE' THEN 'سلفة موظف: ' ELSE 'صرف مستحقات موظف: ' END || COALESCE(v_emp.full_name, '')),
      auth.uid()
    );
    UPDATE public.cashboxes SET current_balance = current_balance - p_amount WHERE id = p_cashbox_id;
  END IF;

  RETURN jsonb_build_object('success', true, 'id', v_entry_id, 'new_balance', v_emp.current_balance + v_signed);
END;
$$;

-- 7. rpc_record_contractor_settlement: check cashbox balance
CREATE OR REPLACE FUNCTION public.rpc_record_contractor_settlement(
  p_org_id uuid,
  p_contractor_id uuid,
  p_entry_date date,
  p_amount numeric,
  p_cashbox_id uuid,
  p_notes text DEFAULT NULL::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_actor RECORD;
  v_con RECORD;
  v_cashbox RECORD;
  v_entry_id UUID;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'يجب تسجيل الدخول أولاً'; END IF;
  SELECT * INTO v_actor FROM public.profiles WHERE id = auth.uid() AND is_active = true;
  IF v_actor.id IS NULL OR v_actor.organization_id <> p_org_id THEN RAISE EXCEPTION 'المستخدم غير مصرح له'; END IF;
  IF v_actor.role_code <> 'ADMIN' AND NOT public.user_has_permission('finance_payment') THEN
    RAISE EXCEPTION 'ليس لديك صلاحية صرف عمولات المقاولين';
  END IF;

  SELECT * INTO v_con FROM public.contractors WHERE id = p_contractor_id AND organization_id = p_org_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'المقاول غير موجود'; END IF;
  IF COALESCE(p_amount, 0) <= 0 THEN RAISE EXCEPTION 'المبلغ يجب أن يكون أكبر من الصفر'; END IF;
  IF p_cashbox_id IS NULL THEN RAISE EXCEPTION 'يجب تحديد الخزينة أو البنك للصرف'; END IF;

  SELECT * INTO v_cashbox FROM public.cashboxes WHERE id = p_cashbox_id AND organization_id = p_org_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'الخزينة أو البنك المحدد غير موجود بالمؤسسة الحالية.'; END IF;
  IF COALESCE(v_cashbox.current_balance, 0) < p_amount THEN
    RAISE EXCEPTION 'رصيد "%" المتاح (%) لا يكفي لصرف عمولة المقاول (%).',
      v_cashbox.name_ar, ROUND(COALESCE(v_cashbox.current_balance, 0), 2), ROUND(p_amount, 2);
  END IF;

  INSERT INTO public.contractor_ledger_entries (
    organization_id, contractor_id, entry_date, entry_type, amount, signed_amount, cashbox_id, notes, created_by
  ) VALUES (
    p_org_id, p_contractor_id, p_entry_date, 'SETTLEMENT', p_amount, -p_amount, p_cashbox_id,
    COALESCE(NULLIF(btrim(COALESCE(p_notes, '')), ''), 'صرف عمولة للمقاول ' || v_con.name_ar), auth.uid()
  ) RETURNING id INTO v_entry_id;

  UPDATE public.contractors SET current_balance = current_balance - p_amount, updated_at = now() WHERE id = p_contractor_id;
  INSERT INTO public.cash_movements (organization_id, cashbox_id, movement_type, amount, source_doc_type, source_doc_id, notes, created_by)
  VALUES (p_org_id, p_cashbox_id, 'PAYMENT', p_amount, 'CONTRACTOR_SETTLEMENT', v_entry_id, 'صرف عمولة مقاول: ' || v_con.name_ar, auth.uid());
  UPDATE public.cashboxes SET current_balance = current_balance - p_amount WHERE id = p_cashbox_id;

  RETURN jsonb_build_object('success', true, 'id', v_entry_id, 'new_balance', v_con.current_balance - p_amount);
END;
$$;
