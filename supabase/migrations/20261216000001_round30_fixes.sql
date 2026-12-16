-- Round 30: Comprehensive financial, stock, size, approval, validation & document fixes.
-- NOTE: Do NOT delete leftover test/QA records (Item 41 constraint).

BEGIN;

-- ============================================================================
-- 1. Idempotent Schema Additions & Policy Alignment
-- ============================================================================

ALTER TABLE public.customers
  ADD COLUMN IF NOT EXISTS credit_balance NUMERIC(15,2) NOT NULL DEFAULT 0.00;

ALTER TABLE public.sales_returns
  ADD COLUMN IF NOT EXISTS debt_reduction_amount NUMERIC(15,2) NOT NULL DEFAULT 0.00,
  ADD COLUMN IF NOT EXISTS credit_added_amount NUMERIC(15,2) NOT NULL DEFAULT 0.00,
  ADD COLUMN IF NOT EXISTS refund_method VARCHAR(30) DEFAULT 'CREDIT',
  ADD COLUMN IF NOT EXISTS cashbox_id UUID REFERENCES public.cashboxes(id) ON DELETE SET NULL;

ALTER TABLE public.payments
  ADD COLUMN IF NOT EXISTS direction VARCHAR(20) NOT NULL DEFAULT 'PAYMENT';

ALTER TABLE public.products
  ADD COLUMN IF NOT EXISTS min_reorder_qty NUMERIC(15,3) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS barcode VARCHAR(100);

ALTER TABLE public.goods_receipts
  ADD COLUMN IF NOT EXISTS status VARCHAR(20) NOT NULL DEFAULT 'RECEIVED',
  ADD COLUMN IF NOT EXISTS cancelled_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS cancelled_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS cancellation_reason TEXT;

ALTER TABLE public.goods_receipts
  DROP CONSTRAINT IF EXISTS goods_receipts_status_check;

ALTER TABLE public.goods_receipts
  ADD CONSTRAINT goods_receipts_status_check CHECK (status IN ('PENDING', 'RECEIVED', 'APPROVED', 'CANCELLED'));

ALTER TABLE public.expenses
  ADD COLUMN IF NOT EXISTS status VARCHAR(20) NOT NULL DEFAULT 'ACTIVE',
  ADD COLUMN IF NOT EXISTS cancelled_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS cancelled_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS cancellation_reason TEXT;

ALTER TABLE public.expenses
  DROP CONSTRAINT IF EXISTS expenses_status_check;

ALTER TABLE public.expenses
  ADD CONSTRAINT expenses_status_check CHECK (status IN ('ACTIVE', 'CANCELLED'));

-- Advance previously posted receipts that already have stock movements from RECEIVED -> APPROVED (P0 #7)
UPDATE public.goods_receipts gr
SET status = 'APPROVED'
WHERE gr.status = 'RECEIVED'
  AND EXISTS (
    SELECT 1 FROM public.stock_movements sm
    WHERE sm.source_doc_type = 'GOODS_RECEIPT'
      AND sm.source_doc_id = gr.id
  );

-- Disable default allow_negative_stock unless intentionally enabled later (P2 #43)
UPDATE public.organizations
SET allow_negative_stock = false
WHERE allow_negative_stock = true;

-- Seed additional construction & store units (P1 #35, P3 #54)
INSERT INTO public.units (code, name_ar, decimal_places)
VALUES
  ('THOUSAND_BRICKS', 'ألف طوبة', 3),
  ('LITER', 'لتر', 2),
  ('METER', 'متر', 2),
  ('PIECE', 'عدد', 0)
ON CONFLICT (code) DO NOTHING;

-- ============================================================================
-- 2. get_next_document_number: Support SREF, DEL and invoice receipt generation (P0 #1, P0 #2)
-- ============================================================================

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
    WHEN 'SREF' THEN 'finance_payment'
    WHEN 'QUO' THEN 'page_quotes_view'
    WHEN 'RES' THEN 'sales_create'
    WHEN 'RET' THEN 'sales_return_approve'
    WHEN 'SUPTX' THEN 'purchases_create'
    WHEN 'DEL' THEN 'inventory_dispatch'
    ELSE NULL
  END;

  v_expected_prefix := CASE p_doc_type
    WHEN 'INV' THEN 'INV'
    WHEN 'GR' THEN 'GR'
    WHEN 'REC' THEN 'REC'
    WHEN 'PAY' THEN 'PAY'
    WHEN 'SREF' THEN 'SREF'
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
     AND NOT (p_doc_type = 'SUPTX' AND public.user_has_permission('finance_payment'))
     AND NOT (p_doc_type = 'REC' AND public.user_has_any_permission(ARRAY['sales_create', 'sales_approve']))
     AND NOT (p_doc_type = 'DEL' AND public.user_has_any_permission(ARRAY['sales_create', 'page_delivery_view'])) THEN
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

-- ============================================================================
-- 3. Fix trg_sync_stock_balance & Reconcile Existing Drift (P0 #8, P0 #10)
-- ============================================================================

CREATE OR REPLACE FUNCTION public.trg_sync_stock_balance()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.source_doc_type IN (
    'STOCK_RECONCILIATION', 'STOCK_RECONCILIATION_REVERSAL', 'LOAD_TEST'
  ) THEN
    RETURN NEW;
  END IF;

  INSERT INTO public.stock_balances (organization_id, warehouse_id, product_id, balance)
  VALUES (NEW.organization_id, NEW.warehouse_id, NEW.product_id, NEW.quantity)
  ON CONFLICT (organization_id, warehouse_id, product_id)
  DO UPDATE SET balance = public.stock_balances.balance + EXCLUDED.balance;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.trg_sync_stock_balance() FROM PUBLIC, anon, authenticated;

-- One-time idempotent reconciliation so stock_balances reflects all active returns & movements
WITH scopes AS (
  SELECT organization_id, warehouse_id, product_id FROM public.stock_movements
  UNION
  SELECT sr.organization_id, srl.target_warehouse_id, srl.product_id
  FROM public.sales_returns sr
  JOIN public.sales_return_lines srl ON srl.sales_return_id = sr.id
  WHERE sr.status = 'APPROVED'
  UNION
  SELECT organization_id, warehouse_id, product_id FROM public.stock_balances
),
movement_balances AS (
  SELECT organization_id, warehouse_id, product_id, SUM(quantity) AS balance
  FROM public.stock_movements
  WHERE source_doc_type NOT IN (
    'SALES_RETURN', 'SALES_RETURN_CORRECTION', 'SALES_RETURN_VOID',
    'STOCK_RECONCILIATION', 'STOCK_RECONCILIATION_REVERSAL', 'LOAD_TEST'
  )
  GROUP BY organization_id, warehouse_id, product_id
),
approved_returns AS (
  SELECT sr.organization_id, srl.target_warehouse_id AS warehouse_id, srl.product_id,
         SUM(srl.returned_quantity * COALESCE(sil.conversion_factor, 1)) AS balance
  FROM public.sales_returns sr
  JOIN public.sales_return_lines srl ON srl.sales_return_id = sr.id
  JOIN public.sales_invoice_lines sil ON sil.id = srl.original_line_id
  WHERE sr.status = 'APPROVED'
    AND srl.reversal_of_line_id IS NULL
  GROUP BY sr.organization_id, srl.target_warehouse_id, srl.product_id
)
INSERT INTO public.stock_balances (organization_id, warehouse_id, product_id, balance)
SELECT s.organization_id, s.warehouse_id, s.product_id,
       ROUND(COALESCE(mb.balance, 0) + COALESCE(ar.balance, 0), 3)
FROM scopes s
LEFT JOIN movement_balances mb
  ON mb.organization_id = s.organization_id AND mb.warehouse_id = s.warehouse_id AND mb.product_id = s.product_id
LEFT JOIN approved_returns ar
  ON ar.organization_id = s.organization_id AND ar.warehouse_id = s.warehouse_id AND ar.product_id = s.product_id
ON CONFLICT (organization_id, warehouse_id, product_id)
DO UPDATE SET balance = EXCLUDED.balance;

-- ============================================================================
-- 4. rpc_create_payment_voucher: Reliable Two-Way Supplier Payment/Refund (P0 #1)
-- ============================================================================

CREATE OR REPLACE FUNCTION public.rpc_create_payment_voucher(
  p_org_id uuid,
  p_cashbox_id uuid,
  p_supplier_id uuid,
  p_payment_date date,
  p_amount numeric,
  p_payment_method varchar,
  p_direction varchar,
  p_notes text,
  p_paid_by uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_profile RECORD;
  v_cashbox RECORD;
  v_supplier RECORD;
  v_pay_id UUID;
  v_pay_num VARCHAR;
  v_dir VARCHAR := COALESCE(p_direction, 'PAYMENT');
BEGIN
  IF auth.uid() IS NULL OR p_paid_by IS DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION 'يجب تسجيل الدخول باسم الموظف المعتمد';
  END IF;

  SELECT * INTO v_profile FROM public.profiles WHERE id = auth.uid() AND is_active = true;
  IF v_profile.id IS NULL OR v_profile.organization_id <> p_org_id THEN
    RAISE EXCEPTION 'الموظف غير مصرح له بهذه المؤسسة';
  END IF;
  IF v_profile.role_code <> 'ADMIN' AND NOT public.user_has_permission('finance_payment') THEN
    RAISE EXCEPTION 'ليس لديك صلاحية تنفيذ سندات صرف واسترداد الموردين';
  END IF;

  IF v_dir NOT IN ('PAYMENT', 'REFUND') OR COALESCE(p_amount, 0) <= 0 THEN
    RAISE EXCEPTION 'اتجاه الحركة أو المبلغ غير صحيح';
  END IF;

  SELECT * INTO v_cashbox FROM public.cashboxes WHERE id = p_cashbox_id AND organization_id = p_org_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'الخزينة المحددة غير موجودة بالمؤسسة الحالية'; END IF;

  SELECT * INTO v_supplier FROM public.suppliers WHERE id = p_supplier_id AND organization_id = p_org_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'المورد المحدد غير موجود بالمؤسسة الحالية'; END IF;

  IF v_dir = 'PAYMENT' AND COALESCE(v_cashbox.current_balance, 0) < p_amount THEN
    RAISE EXCEPTION 'رصيد الخزينة المتاح (%) غير كافٍ لصرف المبلغ (%)', v_cashbox.current_balance, p_amount;
  END IF;

  v_pay_num := public.get_next_document_number(p_org_id, CASE WHEN v_dir = 'REFUND' THEN 'SREF' ELSE 'PAY' END, CASE WHEN v_dir = 'REFUND' THEN 'SREF' ELSE 'PAY' END);

  INSERT INTO public.payments (
    organization_id, cashbox_id, supplier_id, payment_number, payment_date, amount, payment_method, direction, notes, paid_by
  ) VALUES (
    p_org_id, p_cashbox_id, p_supplier_id, v_pay_num, p_payment_date, p_amount, COALESCE(p_payment_method, 'CASH'), v_dir, NULLIF(btrim(COALESCE(p_notes, '')), ''), p_paid_by
  ) RETURNING id INTO v_pay_id;

  IF v_dir = 'PAYMENT' THEN
    INSERT INTO public.cash_movements (organization_id, cashbox_id, movement_type, amount, source_doc_type, source_doc_id, notes, created_by)
    VALUES (p_org_id, p_cashbox_id, 'PAYMENT', p_amount, 'PAYMENT_VOUCHER', v_pay_id, COALESCE(NULLIF(btrim(COALESCE(p_notes, '')), ''), 'سند صرف لمورد ' || v_pay_num), p_paid_by);

    UPDATE public.cashboxes SET current_balance = current_balance - p_amount WHERE id = p_cashbox_id;
    UPDATE public.suppliers SET current_balance = current_balance - p_amount, updated_at = now() WHERE id = p_supplier_id;
  ELSE
    INSERT INTO public.cash_movements (organization_id, cashbox_id, movement_type, amount, source_doc_type, source_doc_id, notes, created_by)
    VALUES (p_org_id, p_cashbox_id, 'RECEIPT', p_amount, 'SUPPLIER_REFUND', v_pay_id, COALESCE(NULLIF(btrim(COALESCE(p_notes, '')), ''), 'استرداد نقدي من المورد ' || v_pay_num), p_paid_by);

    UPDATE public.cashboxes SET current_balance = current_balance + p_amount WHERE id = p_cashbox_id;
    UPDATE public.suppliers SET current_balance = current_balance + p_amount, updated_at = now() WHERE id = p_supplier_id;
  END IF;

  INSERT INTO public.audit_logs (organization_id, user_id, action, entity_name, entity_id, new_values)
  VALUES (p_org_id, p_paid_by, CASE WHEN v_dir = 'REFUND' THEN 'SUPPLIER_REFUND_VOUCHER' ELSE 'PAYMENT_VOUCHER' END, 'payments', v_pay_id,
    jsonb_build_object('payment_number', v_pay_num, 'supplier_id', p_supplier_id, 'amount', p_amount, 'direction', v_dir));

  RETURN jsonb_build_object('success', true, 'id', v_pay_id, 'payment_number', v_pay_num, 'direction', v_dir);
END;
$function$;

-- ============================================================================
-- 5. rpc_approve_sales_invoice: Emit Receipt Row on Instant Cash Collection + Log Negative Stock Override (P0 #2, P2 #43)
-- ============================================================================

CREATE OR REPLACE FUNCTION public.rpc_approve_sales_invoice(p_invoice_id uuid, p_approved_by uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_inv RECORD;
  v_line RECORD;
  v_layer RECORD;
  v_prod RECORD;
  v_org_allow_negative BOOLEAN;
  v_needed NUMERIC(15,3);
  v_take NUMERIC(15,3);
  v_line_cogs NUMERIC(15,2);
  v_total_cogs NUMERIC(15,2) := 0.00;
  v_default_cashbox_id UUID;
  v_default_pay_code VARCHAR := 'CASH';
  v_all_fulfilled BOOLEAN;
  v_doc_at TIMESTAMPTZ;
  v_rec_num VARCHAR;
BEGIN
  SELECT * INTO v_inv FROM public.sales_invoices WHERE id = p_invoice_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'الفاتورة غير موجودة'; END IF;
  IF v_inv.status NOT IN ('DRAFT', 'PENDING_APPROVAL') THEN
    RAISE EXCEPTION 'لا يمكن اعتماد الفاتورة لأن حالتها الحالية هي: %', v_inv.status;
  END IF;

  v_doc_at := (v_inv.invoice_date::timestamp + time '12:00:00') AT TIME ZONE 'Africa/Cairo';
  SELECT allow_negative_stock INTO v_org_allow_negative FROM public.organizations WHERE id = v_inv.organization_id;

  FOR v_line IN SELECT * FROM public.sales_invoice_lines WHERE sales_invoice_id = p_invoice_id FOR UPDATE
  LOOP
    v_needed := v_line.base_quantity;
    v_line_cogs := 0.00;

    IF COALESCE(v_inv.is_direct_dropship, false) THEN
      SELECT replacement_cost INTO v_prod FROM public.products WHERE id = v_line.product_id;
      v_line_cogs := COALESCE(v_prod.replacement_cost, 0) * v_line.base_quantity;
    ELSE
      FOR v_layer IN
        SELECT * FROM public.inventory_cost_layers
        WHERE warehouse_id = v_inv.warehouse_id
          AND product_id = v_line.product_id
          AND is_exhausted = false
          AND remaining_qty > 0
        ORDER BY received_at ASC
        FOR UPDATE
      LOOP
        EXIT WHEN v_needed <= 0;
        v_take := LEAST(v_layer.remaining_qty, v_needed);
        v_line_cogs := v_line_cogs + (v_take * v_layer.total_unit_cost);

        INSERT INTO public.cost_allocations (sales_invoice_line_id, cost_layer_id, quantity_consumed, unit_cost_applied, total_cost)
        VALUES (v_line.id, v_layer.id, v_take, v_layer.total_unit_cost, v_take * v_layer.total_unit_cost);

        UPDATE public.inventory_cost_layers
        SET remaining_qty = remaining_qty - v_take,
            is_exhausted = (remaining_qty - v_take <= 0)
        WHERE id = v_layer.id;

        v_needed := v_needed - v_take;
      END LOOP;

      IF v_needed > 0 AND NOT COALESCE(v_org_allow_negative, false) THEN
        RAISE EXCEPTION 'رصيد الصنف غير كافٍ في المخزن المعتمد. العجز المتبقي: % بوحدة الأساس', v_needed;
      END IF;

      IF v_needed > 0 THEN
        SELECT replacement_cost INTO v_prod FROM public.products WHERE id = v_line.product_id;
        v_line_cogs := v_line_cogs + (v_needed * COALESCE(v_prod.replacement_cost, 0));

        INSERT INTO public.audit_logs (organization_id, user_id, action, entity_name, entity_id, new_values)
        VALUES (
          v_inv.organization_id,
          p_approved_by,
          'NEGATIVE_STOCK_OVERRIDE',
          'stock_balances',
          v_line.product_id,
          jsonb_build_object(
            'invoice_number', v_inv.invoice_number,
            'warehouse_id', v_inv.warehouse_id,
            'product_id', v_line.product_id,
            'product_name_snap', v_line.product_name_snap,
            'deficit_base_qty', v_needed
          )
        );
      END IF;

      INSERT INTO public.stock_movements (
        organization_id, warehouse_id, product_id, product_size_id, size_label_snap, movement_type, quantity,
        unit_cost_allocated, source_doc_type, source_doc_id, movement_at, created_by
      ) VALUES (
        v_inv.organization_id,
        v_inv.warehouse_id,
        v_line.product_id,
        v_line.product_size_id,
        v_line.size_label_snap,
        CASE WHEN COALESCE(v_line.is_scrap, false) THEN 'SCRAP_ISSUE'::public.movement_type_enum ELSE 'SALES_ISSUE'::public.movement_type_enum END,
        -v_line.base_quantity,
        CASE WHEN v_line.base_quantity > 0 THEN v_line_cogs / v_line.base_quantity ELSE 0 END,
        'SALES_INVOICE',
        v_inv.id,
        v_doc_at,
        p_approved_by
      );

      IF v_line.product_size_id IS NOT NULL THEN
        UPDATE public.product_sizes
        SET stock_qty = stock_qty - v_line.base_quantity,
            updated_at = now()
        WHERE id = v_line.product_size_id;
      END IF;
    END IF;

    UPDATE public.sales_invoice_lines SET historical_cogs = v_line_cogs WHERE id = v_line.id;
    v_total_cogs := v_total_cogs + v_line_cogs;

    IF v_line.source_reservation_line_id IS NOT NULL THEN
      UPDATE public.reservation_lines
      SET fulfilled_base_qty = LEAST(base_quantity, fulfilled_base_qty + v_line.base_quantity)
      WHERE id = v_line.source_reservation_line_id;
    END IF;
  END LOOP;

  IF v_inv.source_reservation_id IS NOT NULL THEN
    SELECT NOT EXISTS (
      SELECT 1 FROM public.reservation_lines
      WHERE reservation_id = v_inv.source_reservation_id AND fulfilled_base_qty < base_quantity
    ) INTO v_all_fulfilled;

    UPDATE public.reservations
    SET status = CASE WHEN v_all_fulfilled THEN 'COMPLETED' ELSE 'PARTIAL_DELIVERY' END,
        updated_at = now()
    WHERE id = v_inv.source_reservation_id AND status <> 'CANCELLED';
  END IF;

  IF v_inv.customer_id IS NOT NULL THEN
    UPDATE public.customers
    SET current_balance = current_balance + v_inv.remaining_balance,
        updated_at = now()
    WHERE id = v_inv.customer_id;
  END IF;

  IF v_inv.contractor_id IS NOT NULL AND COALESCE(v_inv.contractor_commission_amount, 0) > 0 THEN
    INSERT INTO public.contractor_ledger_entries (
      organization_id, contractor_id, sales_invoice_id, entry_date, entry_type,
      amount, signed_amount, notes, created_by
    ) VALUES (
      v_inv.organization_id, v_inv.contractor_id, v_inv.id, v_inv.invoice_date, 'COMMISSION',
      v_inv.contractor_commission_amount, v_inv.contractor_commission_amount,
      'عمولة مقاول عن فاتورة رقم ' || v_inv.invoice_number, p_approved_by
    );
    UPDATE public.contractors
    SET current_balance = current_balance + v_inv.contractor_commission_amount,
        updated_at = now()
    WHERE id = v_inv.contractor_id;
  END IF;

  IF v_inv.paid_amount > 0 THEN
    IF v_inv.payment_method_id IS NOT NULL THEN
      SELECT cashbox_id, code INTO v_default_cashbox_id, v_default_pay_code FROM public.payment_methods WHERE id = v_inv.payment_method_id;
    END IF;
    IF v_default_cashbox_id IS NULL THEN
      SELECT id INTO v_default_cashbox_id FROM public.cashboxes WHERE branch_id = v_inv.branch_id AND type = 'CASH' AND is_active = true LIMIT 1;
    END IF;
    IF v_default_cashbox_id IS NULL THEN
      SELECT id INTO v_default_cashbox_id FROM public.cashboxes WHERE organization_id = v_inv.organization_id AND is_active = true LIMIT 1;
    END IF;
    IF v_default_cashbox_id IS NOT NULL THEN
      INSERT INTO public.cash_movements (organization_id, cashbox_id, movement_type, amount, source_doc_type, source_doc_id, notes, created_by)
      VALUES (v_inv.organization_id, v_default_cashbox_id, 'RECEIPT', v_inv.paid_amount, 'SALES_INVOICE', v_inv.id, 'تحصيل فوري لفاتورة ' || v_inv.invoice_number, p_approved_by);

      UPDATE public.cashboxes SET current_balance = current_balance + v_inv.paid_amount WHERE id = v_default_cashbox_id;

      IF NOT EXISTS (SELECT 1 FROM public.receipts WHERE sales_invoice_id = v_inv.id) THEN
        v_rec_num := public.get_next_document_number(v_inv.organization_id, 'REC', 'REC');
        INSERT INTO public.receipts (
          organization_id, cashbox_id, customer_id, sales_invoice_id, payment_method_id,
          receipt_number, receipt_date, amount, payment_method, verification_status,
          verified_by, verified_at, total_required_snapshot, previously_paid_snapshot,
          remaining_after_snapshot, notes, received_by
        ) VALUES (
          v_inv.organization_id, v_default_cashbox_id, v_inv.customer_id, v_inv.id, v_inv.payment_method_id,
          v_rec_num, v_inv.invoice_date, v_inv.paid_amount, COALESCE(v_default_pay_code, 'CASH'), 'APPROVED',
          p_approved_by, now(), v_inv.total_amount, 0,
          v_inv.remaining_balance, 'تحصيل فوري لفاتورة ' || v_inv.invoice_number, p_approved_by
        );
      END IF;
    END IF;
  END IF;

  UPDATE public.sales_invoices
  SET status = 'APPROVED', approved_by = p_approved_by, approved_at = now(), updated_at = now()
  WHERE id = p_invoice_id;

  INSERT INTO public.audit_logs (organization_id, user_id, action, entity_name, entity_id, new_values)
  VALUES (v_inv.organization_id, p_approved_by, 'APPROVE', 'sales_invoices', v_inv.id,
    jsonb_build_object('invoice_number', v_inv.invoice_number, 'total_amount', v_inv.total_amount, 'paid_amount', v_inv.paid_amount, 'historical_cogs', v_total_cogs));

  RETURN jsonb_build_object('success', true, 'invoice_id', v_inv.id, 'invoice_number', v_inv.invoice_number, 'status', 'APPROVED', 'historical_cogs', v_total_cogs);
END;
$function$;

-- ============================================================================
-- 6. rpc_process_sales_return_core & rpc_void_sales_return: Paid vs Credit Split (P0 #3, P0 #10)
-- ============================================================================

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
  v_ret_line_id UUID;
  v_restored_layer_id UUID;
  v_orig_remaining NUMERIC(15,2);
  v_prior_debt_reduced NUMERIC(15,2);
  v_remaining_unpaid NUMERIC(15,2);
  v_debt_reduction NUMERIC(15,2) := 0.00;
  v_credit_added NUMERIC(15,2) := 0.00;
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
    total_refund_amount, net_refund_amount, vat_refund_amount,
    refund_method, cashbox_id, reason, approved_by
  ) VALUES (
    v_inv.organization_id, v_inv.id, v_return_num, p_return_date,
    0.00, 0.00, 0.00,
    p_refund_method, p_cashbox_id, p_reason, p_approved_by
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
    ) RETURNING id INTO v_ret_line_id;

    -- trg_convert_sales_return_movement converts entered_qty -> base_qty before INSERT;
    -- trg_sync_stock_balance then credits stock_balances atomically.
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
      ) RETURNING id INTO v_restored_layer_id;

      UPDATE public.sales_return_lines
      SET restored_cost_layer_id = v_restored_layer_id
      WHERE id = v_ret_line_id;
    END IF;
  END LOOP;

  IF p_refund_method = 'CREDIT' THEN
    IF v_inv.customer_id IS NOT NULL THEN
      v_orig_remaining := GREATEST(0, COALESCE(v_inv.total_amount, 0) - COALESCE(v_inv.paid_amount, 0));
      SELECT COALESCE(SUM(debt_reduction_amount), 0) INTO v_prior_debt_reduced
      FROM public.sales_returns
      WHERE original_invoice_id = v_inv.id AND status <> 'VOIDED' AND id <> v_return_id;

      v_remaining_unpaid := GREATEST(0, v_orig_remaining - v_prior_debt_reduced);
      v_debt_reduction := LEAST(v_total_refund, v_remaining_unpaid);
      v_credit_added := ROUND(v_total_refund - v_debt_reduction, 2);

      UPDATE public.customers
      SET current_balance = current_balance - v_debt_reduction,
          credit_balance = COALESCE(credit_balance, 0) + v_credit_added,
          updated_at = now()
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

  UPDATE public.sales_returns
  SET total_refund_amount = v_total_refund,
      net_refund_amount = v_total_net_refund,
      vat_refund_amount = v_total_vat_refund,
      debt_reduction_amount = v_debt_reduction,
      credit_added_amount = v_credit_added
  WHERE id = v_return_id;

  INSERT INTO public.audit_logs (organization_id, user_id, action, entity_name, entity_id, new_values)
  VALUES (
    v_inv.organization_id, p_approved_by, 'SALES_RETURN', 'sales_returns', v_return_id,
    jsonb_build_object('return_number', v_return_num, 'original_invoice_number', v_inv.invoice_number,
      'total_refund_amount', v_total_refund, 'debt_reduction_amount', v_debt_reduction,
      'credit_added_amount', v_credit_added, 'refund_method', p_refund_method)
  );

  RETURN jsonb_build_object(
    'success', true, 'return_id', v_return_id, 'return_number', v_return_num,
    'total_refund_amount', v_total_refund, 'debt_reduction_amount', v_debt_reduction, 'credit_added_amount', v_credit_added
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.rpc_void_sales_return(
  p_return_id UUID,
  p_reason TEXT
) RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_profile_org_id UUID;
  v_role_code VARCHAR;
  v_invoice_id UUID;
  v_customer_id UUID;
  v_return public.sales_returns%ROWTYPE;
  v_line public.sales_return_lines%ROWTYPE;
  v_orig_line public.sales_invoice_lines%ROWTYPE;
  v_base_returned NUMERIC(15,3);
  v_cash_movement_count INTEGER;
  v_cash_movement_total NUMERIC(15,2);
  v_debt_rev NUMERIC(15,2);
  v_credit_rev NUMERIC(15,2);
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'يجب تسجيل الدخول لإلغاء المرتجع';
  END IF;

  IF p_reason IS NULL OR char_length(btrim(p_reason)) < 3 THEN
    RAISE EXCEPTION 'سبب إلغاء المرتجع مطلوب بالتدقيق';
  END IF;

  SELECT organization_id, role_code
  INTO v_profile_org_id, v_role_code
  FROM public.profiles
  WHERE id = auth.uid() AND is_active = true;

  IF v_profile_org_id IS NULL THEN
    RAISE EXCEPTION 'حساب الموظف غير موجود أو غير نشط';
  END IF;

  IF v_role_code <> 'ADMIN' AND NOT public.user_has_permission('sales_return_approve') THEN
    RAISE EXCEPTION 'ليس لديك صلاحية إلغاء مرتجعات المبيعات';
  END IF;

  SELECT original_invoice_id INTO v_invoice_id
  FROM public.sales_returns
  WHERE id = p_return_id AND organization_id = v_profile_org_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'إذن المرتجع غير موجود بالمؤسسة الحالية';
  END IF;

  PERFORM 1 FROM public.sales_invoices
  WHERE id = v_invoice_id AND organization_id = v_profile_org_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'الفاتورة الأصلية للمرتجع غير موجودة';
  END IF;

  SELECT * INTO v_return
  FROM public.sales_returns
  WHERE id = p_return_id AND organization_id = v_profile_org_id FOR UPDATE;
  IF v_return.status <> 'APPROVED' THEN
    RAISE EXCEPTION 'تم إلغاء إذن المرتجع من قبل';
  END IF;

  SELECT customer_id INTO v_customer_id FROM public.sales_invoices WHERE id = v_invoice_id;

  FOR v_line IN
    SELECT * FROM public.sales_return_lines
    WHERE sales_return_id = p_return_id AND reversal_of_line_id IS NULL
    ORDER BY id FOR UPDATE
  LOOP
    SELECT * INTO v_orig_line FROM public.sales_invoice_lines WHERE id = v_line.original_line_id;
    v_base_returned := ROUND(v_line.returned_quantity * COALESCE(v_orig_line.conversion_factor, 1), 3);

    IF NOT v_line.is_damaged THEN
      IF v_line.restored_cost_layer_id IS NOT NULL THEN
        UPDATE public.inventory_cost_layers
        SET remaining_qty = remaining_qty - v_base_returned,
            is_exhausted = (remaining_qty - v_base_returned <= 0)
        WHERE id = v_line.restored_cost_layer_id
          AND organization_id = v_profile_org_id
          AND remaining_qty = initial_qty
          AND remaining_qty >= v_base_returned;
        IF NOT FOUND THEN
          RAISE EXCEPTION 'لا يمكن إلغاء المرتجع بعد استخدام كمية من طبقته التاريخية';
        END IF;
      END IF;

      IF v_orig_line.product_size_id IS NOT NULL THEN
        UPDATE public.product_sizes
        SET stock_qty = GREATEST(0, COALESCE(stock_qty, 0) - v_base_returned), updated_at = now()
        WHERE id = v_orig_line.product_size_id;
      END IF;
    END IF;

    UPDATE public.stock_balances
    SET balance = balance - v_base_returned
    WHERE organization_id = v_profile_org_id
      AND warehouse_id = v_line.target_warehouse_id
      AND product_id = v_line.product_id;

    INSERT INTO public.sales_return_lines (
      sales_return_id, original_line_id, product_id, returned_quantity, unit_id,
      is_damaged, target_warehouse_id, historical_unit_cost, total_refund, reversal_of_line_id
    ) VALUES (
      p_return_id, v_line.original_line_id, v_line.product_id, -v_line.returned_quantity, v_line.unit_id,
      v_line.is_damaged, v_line.target_warehouse_id, v_line.historical_unit_cost, -v_line.total_refund, v_line.id
    );
  END LOOP;

  IF v_return.refund_method = 'CASH' THEN
    IF v_return.cashbox_id IS NULL THEN
      RAISE EXCEPTION 'لا توجد خزينة مرتبطة برد المرتجع النقدي';
    END IF;
    SELECT count(*), COALESCE(sum(amount), 0) INTO v_cash_movement_count, v_cash_movement_total
    FROM public.cash_movements
    WHERE organization_id = v_profile_org_id AND cashbox_id = v_return.cashbox_id
      AND source_doc_type = 'SALES_RETURN' AND source_doc_id = p_return_id AND movement_type = 'PAYMENT';

    IF v_cash_movement_count <> 1 OR v_cash_movement_total <> v_return.total_refund_amount THEN
      RAISE EXCEPTION 'تعذر مطابقة حركة صرف المرتجع الأصلية';
    END IF;

    INSERT INTO public.cash_movements (
      organization_id, cashbox_id, movement_type, amount, source_doc_type, source_doc_id, notes, created_by
    ) VALUES (
      v_profile_org_id, v_return.cashbox_id, 'RECEIPT', v_return.total_refund_amount,
      'SALES_RETURN_VOID', p_return_id, 'عكس صرف المرتجع رقم ' || v_return.return_number || ' بسبب: ' || btrim(p_reason), auth.uid()
    );

    UPDATE public.cashboxes
    SET current_balance = current_balance + v_return.total_refund_amount
    WHERE id = v_return.cashbox_id AND organization_id = v_profile_org_id;
  ELSIF v_customer_id IS NOT NULL THEN
    v_debt_rev := COALESCE(v_return.debt_reduction_amount, v_return.total_refund_amount);
    v_credit_rev := COALESCE(v_return.credit_added_amount, 0);
    IF v_debt_rev = 0 AND v_credit_rev = 0 THEN
      v_debt_rev := v_return.total_refund_amount;
    END IF;
    UPDATE public.customers
    SET current_balance = current_balance + v_debt_rev,
        credit_balance = GREATEST(0, COALESCE(credit_balance, 0) - v_credit_rev),
        updated_at = now()
    WHERE id = v_customer_id;
  END IF;

  UPDATE public.sales_returns
  SET status = 'VOIDED', voided_at = now(), void_reason = btrim(p_reason), reversed_by = auth.uid()
  WHERE id = p_return_id AND organization_id = v_profile_org_id;

  INSERT INTO public.audit_logs (organization_id, user_id, action, entity_name, entity_id, old_values, new_values)
  VALUES (
    v_profile_org_id, auth.uid(), 'SALES_RETURN_VOID', 'sales_returns', p_return_id,
    jsonb_build_object('status', 'APPROVED', 'total_refund_amount', v_return.total_refund_amount),
    jsonb_build_object('status', 'VOIDED', 'return_number', v_return.return_number, 'reason', btrim(p_reason), 'total_refund_amount', v_return.total_refund_amount)
  );

  RETURN jsonb_build_object('success', true, 'return_id', p_return_id, 'return_number', v_return.return_number, 'status', 'VOIDED', 'reason', btrim(p_reason));
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_void_sales_return(UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_void_sales_return(UUID, TEXT) TO authenticated;

-- ============================================================================
-- 7. rpc_cancel_reservation: Credit credit_balance cleanly on CREDIT_CUSTOMER (P0 #4)
-- ============================================================================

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
    IF v_res.customer_id IS NOT NULL THEN
      UPDATE public.customers
      SET credit_balance = COALESCE(credit_balance, 0) + v_paid,
          current_balance = current_balance + v_paid,
          updated_at = now()
      WHERE id = v_res.customer_id;
    END IF;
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

-- ============================================================================
-- 8. Money-Out Guards: Employee Settlement/Advance & Contractor Settlement & Supplier Bonus + Stock Out Availability (P0 #5, P0 #6)
-- ============================================================================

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
  v_max_advance NUMERIC(15,2);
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

  IF p_entry_type = 'SETTLEMENT' AND p_amount > GREATEST(0, COALESCE(v_emp.current_balance, 0)) THEN
    RAISE EXCEPTION 'لا يمكن صرف مستحقات (%) تتجاوز الرصيد المستحق للموظف (%).',
      ROUND(p_amount, 2), ROUND(GREATEST(0, COALESCE(v_emp.current_balance, 0)), 2);
  END IF;

  IF p_entry_type = 'ADVANCE' THEN
    v_max_advance := GREATEST(0, COALESCE(v_emp.base_salary, 0)) + GREATEST(0, COALESCE(v_emp.current_balance, 0));
    IF v_max_advance <= 0 OR p_amount > v_max_advance THEN
      RAISE EXCEPTION 'لا يمكن صرف سلفة (%) تتجاوز الراتب الأساسي والمستحق للموظف (%).',
        ROUND(p_amount, 2), ROUND(v_max_advance, 2);
    END IF;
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
  IF p_amount > GREATEST(0, COALESCE(v_con.current_balance, 0)) THEN
    RAISE EXCEPTION 'لا يمكن صرف عمولة (%) تتجاوز الرصيد المستحق للمقاول (%).',
      ROUND(p_amount, 2), ROUND(GREATEST(0, COALESCE(v_con.current_balance, 0)), 2);
  END IF;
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
  v_sup RECORD;
  v_cashbox RECORD;
  v_line_amt NUMERIC(15,2);
  v_doc_at TIMESTAMPTZ;
  v_avail NUMERIC(15,3);
BEGIN
  IF auth.uid() IS NULL OR auth.uid() <> p_created_by THEN
    RAISE EXCEPTION 'يجب المصادقة لتنفيذ حركة المورد';
  END IF;

  SELECT * INTO v_sup FROM public.suppliers WHERE id = p_supplier_id AND organization_id = p_org_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'المورد المحدد غير موجود بالمؤسسة الحالية.';
  END IF;

  v_doc_at := (p_tx_date::timestamp + time '12:00:00') AT TIME ZONE 'Africa/Cairo';

  IF jsonb_array_length(COALESCE(p_lines, '[]'::jsonb)) > 0 THEN
    v_total := 0;
    FOR v_item IN SELECT * FROM jsonb_array_elements(p_lines) LOOP
      v_total := v_total + ((v_item->>'quantity')::NUMERIC(15,3) * (v_item->>'unit_price')::NUMERIC(15,2));
    END LOOP;
  END IF;

  IF p_tx_type = 'BONUS_CREDIT' AND v_total > GREATEST(0, COALESCE(v_sup.current_balance, 0)) THEN
    RAISE EXCEPTION 'مكافأة أو خصم المورد (%) يتجاوز الرصيد المستحق للمورد (%).',
      ROUND(v_total, 2), ROUND(GREATEST(0, COALESCE(v_sup.current_balance, 0)), 2);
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

  -- Check stock availability before creating header/lines for SUPPLIER_RETURN & SCRAP_BARTER_OUT (P0 #6)
  IF p_tx_type IN ('SUPPLIER_RETURN', 'SCRAP_BARTER_OUT') THEN
    IF p_warehouse_id IS NULL THEN
      RAISE EXCEPTION 'يجب تحديد المخزن لإرجاع البضاعة أو مقايضة التوالف.';
    END IF;
    IF jsonb_array_length(COALESCE(p_lines, '[]'::jsonb)) = 0 THEN
      RAISE EXCEPTION 'يجب إضافة صنف واحد على الأقل لحركة المرتجع أو المقايضة.';
    END IF;
    FOR v_item IN SELECT * FROM jsonb_array_elements(p_lines) LOOP
      SELECT id, name_ar INTO v_prod FROM public.products WHERE id = (v_item->>'product_id')::UUID;
      SELECT balance INTO v_avail FROM public.stock_balances
      WHERE organization_id = p_org_id AND warehouse_id = p_warehouse_id AND product_id = v_prod.id FOR UPDATE;
      IF NOT FOUND THEN
        SELECT COALESCE(SUM(quantity), 0) INTO v_avail FROM public.stock_movements
        WHERE organization_id = p_org_id AND warehouse_id = p_warehouse_id AND product_id = v_prod.id;
      END IF;
      IF COALESCE(v_avail, 0) < (v_item->>'quantity')::NUMERIC(15,3) THEN
        RAISE EXCEPTION 'الرصيد المتاح للصنف "%" بالمخزن (%) لا يكفي لإرجاع الكمية المطلوبة (%).',
          COALESCE(v_prod.name_ar, 'الصنف'), ROUND(COALESCE(v_avail, 0), 3), ROUND((v_item->>'quantity')::NUMERIC(15,3), 3);
      END IF;
    END LOOP;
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

-- ============================================================================
-- 9. rpc_receive_goods_with_layers_core: Advance Goods Receipt Status -> APPROVED (P0 #7)
-- ============================================================================

CREATE OR REPLACE FUNCTION public.rpc_receive_goods_with_layers_core(p_receipt_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_rcpt RECORD;
  v_line RECORD;
  v_total_freight NUMERIC(15,2) := 0.00;
  v_total_unloading NUMERIC(15,2) := 0.00;
  v_total_weight NUMERIC(15,3) := 0.00;
  v_unit_freight NUMERIC(15,4);
  v_unit_unloading NUMERIC(15,4);
  v_layer_id UUID;
  v_doc_at TIMESTAMPTZ;
BEGIN
  SELECT * INTO v_rcpt FROM public.goods_receipts WHERE id = p_receipt_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'إذن الاستلام غير موجود'; END IF;

  v_doc_at := (v_rcpt.receipt_date::timestamp + time '12:00:00') AT TIME ZONE 'Africa/Cairo';

  SELECT
    COALESCE(SUM(CASE WHEN expense_type = 'FREIGHT' THEN amount ELSE 0 END), 0),
    COALESCE(SUM(CASE WHEN expense_type = 'UNLOADING_MASHAL' THEN amount ELSE 0 END), 0)
  INTO v_total_freight, v_total_unloading
  FROM public.goods_receipt_expenses
  WHERE goods_receipt_id = p_receipt_id;

  SELECT COALESCE(SUM(base_unit_qty), 0) INTO v_total_weight
  FROM public.goods_receipt_lines
  WHERE goods_receipt_id = p_receipt_id;

  FOR v_line IN SELECT * FROM public.goods_receipt_lines WHERE goods_receipt_id = p_receipt_id FOR UPDATE
  LOOP
    IF v_total_weight > 0 THEN
      v_unit_freight := (v_total_freight / v_total_weight);
      v_unit_unloading := (v_total_unloading / v_total_weight);
    ELSE
      v_unit_freight := 0.0000;
      v_unit_unloading := 0.0000;
    END IF;

    UPDATE public.goods_receipt_lines
    SET allocated_freight_unit = v_unit_freight,
        allocated_unloading_unit = v_unit_unloading
    WHERE id = v_line.id;

    INSERT INTO public.inventory_cost_layers (
      organization_id, warehouse_id, product_id, goods_receipt_line_id,
      initial_qty, remaining_qty, purchase_unit_price, landed_cost_unit, total_unit_cost, is_exhausted, received_at
    ) VALUES (
      v_rcpt.organization_id, v_rcpt.warehouse_id, v_line.product_id, v_line.id,
      v_line.base_unit_qty, v_line.base_unit_qty, v_line.purchase_unit_price,
      (v_unit_freight + v_unit_unloading), (v_line.purchase_unit_price + v_unit_freight + v_unit_unloading),
      false, v_doc_at
    ) RETURNING id INTO v_layer_id;

    INSERT INTO public.stock_movements (
      organization_id, warehouse_id, product_id, product_size_id, size_label_snap, movement_type, quantity,
      unit_cost_allocated, source_doc_type, source_doc_id, movement_at, created_by
    ) VALUES (
      v_rcpt.organization_id, v_rcpt.warehouse_id, v_line.product_id,
      v_line.product_size_id, v_line.size_label_snap,
      'PURCHASE_RECEIPT', v_line.base_unit_qty,
      (v_line.purchase_unit_price + v_unit_freight + v_unit_unloading),
      'GOODS_RECEIPT', v_rcpt.id, v_doc_at, v_rcpt.received_by
    );

    IF v_line.product_size_id IS NOT NULL THEN
      UPDATE public.product_sizes
      SET stock_qty = stock_qty + v_line.base_unit_qty,
          updated_at = now()
      WHERE id = v_line.product_size_id;
    END IF;
  END LOOP;

  IF v_rcpt.supplier_id IS NOT NULL THEN
    UPDATE public.suppliers
    SET current_balance = current_balance + (
      SELECT COALESCE(SUM(total_line_cost), 0)
      FROM public.goods_receipt_lines
      WHERE goods_receipt_id = p_receipt_id
    ),
    updated_at = now()
    WHERE id = v_rcpt.supplier_id;
  END IF;

  UPDATE public.goods_receipts
  SET status = 'APPROVED'
  WHERE id = p_receipt_id;

  RETURN jsonb_build_object('success', true, 'receipt_id', v_rcpt.id, 'receipt_number', v_rcpt.receipt_number, 'status', 'APPROVED');
END;
$function$;

-- ============================================================================
-- 10. rpc_cancel_expense: SECURITY DEFINER so Expense Reversal Never Fails on RLS (P1 #22)
-- ============================================================================

CREATE OR REPLACE FUNCTION public.rpc_cancel_expense(
  p_expense_id UUID,
  p_reason TEXT
) RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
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
  IF v_profile.role_code <> 'ADMIN' AND NOT public.user_has_permission('finance_payment') THEN
    RAISE EXCEPTION 'ليس لديك صلاحية إلغاء المصروفات';
  END IF;
  IF trim(COALESCE(p_reason, '')) = '' THEN
    RAISE EXCEPTION 'سبب إلغاء المصروف مطلوب';
  END IF;

  SELECT * INTO v_expense
  FROM public.expenses
  WHERE id = p_expense_id FOR UPDATE;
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

  RETURN jsonb_build_object('success', true, 'expenseId', p_expense_id, 'refundedAmount', v_expense.amount);
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_cancel_expense(UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_cancel_expense(UUID, TEXT) TO authenticated;

-- ============================================================================
-- 11. rpc_adjust_stock_atomic & rpc_transfer_stock_atomic: Support p_product_size_id (P0 #11, P0 #12)
-- ============================================================================

DROP FUNCTION IF EXISTS public.rpc_adjust_stock_atomic(UUID, UUID, UUID, UUID, TEXT, NUMERIC, TEXT);
DROP FUNCTION IF EXISTS public.rpc_adjust_stock_atomic(UUID, UUID, UUID, UUID, TEXT, NUMERIC, TEXT, UUID);

CREATE OR REPLACE FUNCTION public.rpc_adjust_stock_atomic(
  p_organization_id UUID,
  p_warehouse_id UUID,
  p_product_id UUID,
  p_entered_unit_id UUID,
  p_adjustment_type TEXT,
  p_entered_quantity NUMERIC,
  p_reason TEXT,
  p_product_size_id UUID DEFAULT NULL
) RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_profile RECORD;
  v_product RECORD;
  v_size_label VARCHAR(80);
  v_factor NUMERIC(18,6) := 1;
  v_base_quantity NUMERIC(15,3);
  v_current NUMERIC(15,3);
  v_movement_id UUID;
  v_movement_type movement_type_enum;
  v_signed_quantity NUMERIC(15,3);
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
  IF v_profile.organization_id <> p_organization_id THEN
    RAISE EXCEPTION 'لا يمكن تنفيذ تسوية لمؤسسة أخرى';
  END IF;
  IF v_profile.role_code <> 'ADMIN' AND NOT public.user_has_permission('inventory_adjust') THEN
    RAISE EXCEPTION 'ليس لديك صلاحية تسوية المخزون';
  END IF;
  IF p_entered_quantity IS NULL OR p_entered_quantity <= 0 THEN
    RAISE EXCEPTION 'الكمية يجب أن تكون أكبر من الصفر';
  END IF;
  IF p_adjustment_type IS NULL OR p_adjustment_type NOT IN ('ADD', 'SUB') THEN
    RAISE EXCEPTION 'نوع تسوية المخزون غير معروف';
  END IF;

  SELECT * INTO v_product
  FROM public.products
  WHERE id = p_product_id AND organization_id = p_organization_id;

  IF v_product.id IS NULL THEN
    RAISE EXCEPTION 'الصنف غير موجود أو لا يتبع المؤسسة الحالية';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.warehouses
    WHERE id = p_warehouse_id AND organization_id = p_organization_id
  ) THEN
    RAISE EXCEPTION 'المخزن غير موجود أو لا يتبع المؤسسة الحالية';
  END IF;

  IF p_product_size_id IS NOT NULL THEN
    SELECT size_label INTO v_size_label
    FROM public.product_sizes
    WHERE id = p_product_size_id AND product_id = p_product_id;
  END IF;

  IF p_entered_unit_id <> v_product.base_unit_id THEN
    SELECT c.multiplier INTO v_factor
    FROM public.product_unit_conversions c
    WHERE c.product_id = p_product_id
      AND c.from_unit_id = p_entered_unit_id
      AND c.to_unit_id = v_product.base_unit_id
      AND c.is_active = true
    ORDER BY c.version DESC, c.effective_from DESC
    LIMIT 1;

    IF v_factor IS NULL THEN
      SELECT 1 / c.multiplier INTO v_factor
      FROM public.product_unit_conversions c
      WHERE c.product_id = p_product_id
        AND c.from_unit_id = v_product.base_unit_id
        AND c.to_unit_id = p_entered_unit_id
        AND c.is_active = true
        AND c.multiplier > 0
      ORDER BY c.version DESC, c.effective_from DESC
      LIMIT 1;
    END IF;

    IF v_factor IS NULL OR v_factor <= 0 THEN
      RAISE EXCEPTION 'لا يوجد معامل تحويل ساري للصنف بين الوحدة المدخلة ووحدة الأساس';
    END IF;
  END IF;

  v_base_quantity := round(p_entered_quantity * v_factor, 3);
  IF v_base_quantity <= 0 THEN
    RAISE EXCEPTION 'الكمية المحولة إلى وحدة الأساس يجب أن تكون أكبر من الصفر';
  END IF;

  SELECT balance INTO v_current
  FROM public.stock_balances
  WHERE organization_id = p_organization_id
    AND warehouse_id = p_warehouse_id
    AND product_id = p_product_id
  FOR UPDATE;

  IF NOT FOUND THEN
    SELECT COALESCE(SUM(quantity), 0) INTO v_current
    FROM public.stock_movements
    WHERE organization_id = p_organization_id
      AND warehouse_id = p_warehouse_id
      AND product_id = p_product_id;
  END IF;

  IF p_adjustment_type = 'SUB' AND v_current < v_base_quantity THEN
    RAISE EXCEPTION 'الكمية أكبر من الرصيد المتاح: % بوحدة الأساس', round(v_current, 3);
  END IF;

  v_movement_type := CASE WHEN p_adjustment_type = 'ADD' THEN 'ADJUSTMENT_ADD'::movement_type_enum ELSE 'ADJUSTMENT_SUB'::movement_type_enum END;
  v_signed_quantity := CASE WHEN p_adjustment_type = 'ADD' THEN v_base_quantity ELSE -v_base_quantity END;

  INSERT INTO public.stock_movements (
    organization_id, warehouse_id, product_id, product_size_id, size_label_snap, movement_type, quantity,
    unit_cost_allocated, source_doc_type, source_doc_id, created_by
  ) VALUES (
    p_organization_id, p_warehouse_id, p_product_id, p_product_size_id, v_size_label, v_movement_type, v_signed_quantity,
    COALESCE(v_product.replacement_cost, 0), 'STOCK_ADJUSTMENT', p_product_id, auth.uid()
  )
  RETURNING id INTO v_movement_id;

  IF p_product_size_id IS NOT NULL THEN
    UPDATE public.product_sizes
    SET stock_qty = GREATEST(0, COALESCE(stock_qty, 0) + v_signed_quantity),
        updated_at = now()
    WHERE id = p_product_size_id;
  END IF;

  IF p_adjustment_type = 'ADD' THEN
    INSERT INTO public.inventory_cost_layers (
      organization_id, warehouse_id, product_id, initial_qty, remaining_qty,
      purchase_unit_price, landed_cost_unit, total_unit_cost, is_exhausted, received_at
    ) VALUES (
      p_organization_id, p_warehouse_id, p_product_id, v_base_quantity, v_base_quantity,
      COALESCE(v_product.replacement_cost, 0), 0, COALESCE(v_product.replacement_cost, 0), false, now()
    );
  END IF;

  INSERT INTO public.audit_logs (
    organization_id, user_id, action, entity_name, entity_id, old_values, new_values
  ) VALUES (
    p_organization_id, auth.uid(), 'ADJUST_STOCK', 'stock_movements', v_movement_id,
    jsonb_build_object('product_id', p_product_id, 'warehouse_id', p_warehouse_id, 'adjustment_type', p_adjustment_type, 'entered_quantity', p_entered_quantity, 'base_quantity', v_base_quantity, 'balance_before', v_current, 'product_size_id', p_product_size_id, 'reason', COALESCE(NULLIF(trim(p_reason), ''), 'تسوية جرد')),
    jsonb_build_object('balance_after', v_current + v_signed_quantity)
  );

  RETURN jsonb_build_object('success', true, 'movementId', v_movement_id, 'baseQuantity', v_base_quantity, 'balanceAfter', v_current + v_signed_quantity);
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_adjust_stock_atomic(UUID, UUID, UUID, UUID, TEXT, NUMERIC, TEXT, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_adjust_stock_atomic(UUID, UUID, UUID, UUID, TEXT, NUMERIC, TEXT, UUID) TO authenticated;

DROP FUNCTION IF EXISTS public.rpc_transfer_stock_atomic(UUID, UUID, UUID, UUID, UUID, NUMERIC, TEXT);
DROP FUNCTION IF EXISTS public.rpc_transfer_stock_atomic(UUID, UUID, UUID, UUID, UUID, NUMERIC, TEXT, UUID);

CREATE OR REPLACE FUNCTION public.rpc_transfer_stock_atomic(
  p_organization_id UUID,
  p_source_warehouse_id UUID,
  p_target_warehouse_id UUID,
  p_product_id UUID,
  p_entered_unit_id UUID,
  p_entered_quantity NUMERIC,
  p_reason TEXT,
  p_product_size_id UUID DEFAULT NULL
) RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_profile RECORD;
  v_product RECORD;
  v_size_label VARCHAR(80);
  v_factor NUMERIC(18,6) := 1;
  v_base_quantity NUMERIC(15,3);
  v_source_before NUMERIC(15,3);
  v_target_before NUMERIC(15,3);
  v_doc_id UUID := gen_random_uuid();
  v_out_id UUID;
  v_in_id UUID;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'يجب تسجيل الدخول أولًا';
  END IF;
  SELECT * INTO v_profile FROM public.profiles WHERE id = auth.uid() AND is_active = true;
  IF v_profile.id IS NULL THEN RAISE EXCEPTION 'حساب الموظف غير موجود أو غير نشط'; END IF;
  IF v_profile.organization_id <> p_organization_id THEN RAISE EXCEPTION 'لا يمكن تنفيذ تحويل لمؤسسة أخرى'; END IF;
  IF v_profile.role_code <> 'ADMIN' AND NOT public.user_has_permission('inventory_transfer') THEN RAISE EXCEPTION 'ليس لديك صلاحية التحويل بين المخازن'; END IF;
  IF p_source_warehouse_id = p_target_warehouse_id THEN RAISE EXCEPTION 'لا يمكن التحويل لنفس المخزن المصدر'; END IF;
  IF p_entered_quantity IS NULL OR p_entered_quantity <= 0 THEN RAISE EXCEPTION 'الكمية يجب أن تكون أكبر من الصفر'; END IF;
  IF trim(COALESCE(p_reason, '')) = '' THEN RAISE EXCEPTION 'سبب التحويل مطلوب'; END IF;

  SELECT * INTO v_product FROM public.products WHERE id = p_product_id AND organization_id = p_organization_id;
  IF v_product.id IS NULL THEN RAISE EXCEPTION 'الصنف غير موجود أو لا يتبع المؤسسة الحالية'; END IF;

  IF p_product_size_id IS NOT NULL THEN
    SELECT size_label INTO v_size_label
    FROM public.product_sizes
    WHERE id = p_product_size_id AND product_id = p_product_id;
  END IF;

  IF p_entered_unit_id <> v_product.base_unit_id THEN
    SELECT c.multiplier INTO v_factor
    FROM public.product_unit_conversions c
    WHERE c.product_id = p_product_id AND c.from_unit_id = p_entered_unit_id
      AND c.to_unit_id = v_product.base_unit_id AND c.is_active = true
    ORDER BY c.version DESC, c.effective_from DESC LIMIT 1;

    IF v_factor IS NULL THEN
      SELECT 1 / c.multiplier INTO v_factor
      FROM public.product_unit_conversions c
      WHERE c.product_id = p_product_id AND c.from_unit_id = v_product.base_unit_id
        AND c.to_unit_id = p_entered_unit_id AND c.is_active = true AND c.multiplier > 0
      ORDER BY c.version DESC, c.effective_from DESC LIMIT 1;
    END IF;
    IF v_factor IS NULL OR v_factor <= 0 THEN RAISE EXCEPTION 'لا يوجد معامل تحويل ساري للصنف بين الوحدة المدخلة ووحدة الأساس'; END IF;
  END IF;

  v_base_quantity := round(p_entered_quantity * v_factor, 3);
  IF v_base_quantity <= 0 THEN RAISE EXCEPTION 'الكمية المحولة إلى وحدة الأساس يجب أن تكون أكبر من الصفر'; END IF;

  SELECT balance INTO v_source_before
  FROM public.stock_balances
  WHERE organization_id = p_organization_id AND warehouse_id = p_source_warehouse_id AND product_id = p_product_id FOR UPDATE;
  IF NOT FOUND THEN
    SELECT COALESCE(SUM(quantity), 0) INTO v_source_before
    FROM public.stock_movements
    WHERE organization_id = p_organization_id AND warehouse_id = p_source_warehouse_id AND product_id = p_product_id;
  END IF;

  SELECT COALESCE((
    SELECT balance FROM public.stock_balances
    WHERE organization_id = p_organization_id AND warehouse_id = p_target_warehouse_id AND product_id = p_product_id
  ), 0) INTO v_target_before;

  IF v_source_before < v_base_quantity THEN
    RAISE EXCEPTION 'الكمية أكبر من الرصيد المتاح في المخزن المصدر: % بوحدة الأساس', round(v_source_before, 3);
  END IF;

  INSERT INTO public.stock_movements (
    organization_id, warehouse_id, product_id, product_size_id, size_label_snap, movement_type, quantity,
    unit_cost_allocated, source_doc_type, source_doc_id, created_by
  ) VALUES (
    p_organization_id, p_source_warehouse_id, p_product_id, p_product_size_id, v_size_label, 'TRANSFER_OUT', -v_base_quantity,
    COALESCE(v_product.replacement_cost, 0), 'STOCK_TRANSFER', v_doc_id, auth.uid()
  ) RETURNING id INTO v_out_id;

  INSERT INTO public.stock_movements (
    organization_id, warehouse_id, product_id, product_size_id, size_label_snap, movement_type, quantity,
    unit_cost_allocated, source_doc_type, source_doc_id, created_by
  ) VALUES (
    p_organization_id, p_target_warehouse_id, p_product_id, p_product_size_id, v_size_label, 'TRANSFER_IN', v_base_quantity,
    COALESCE(v_product.replacement_cost, 0), 'STOCK_TRANSFER', v_doc_id, auth.uid()
  ) RETURNING id INTO v_in_id;

  INSERT INTO public.audit_logs (
    organization_id, user_id, action, entity_name, entity_id, old_values, new_values
  ) VALUES (
    p_organization_id, auth.uid(), 'TRANSFER_STOCK', 'stock_movements', v_out_id,
    jsonb_build_object(
      'product_id', p_product_id, 'warehouse_from', p_source_warehouse_id,
      'warehouse_to', p_target_warehouse_id, 'entered_quantity', p_entered_quantity,
      'entered_unit_id', p_entered_unit_id, 'base_quantity', v_base_quantity,
      'product_size_id', p_product_size_id,
      'source_balance_before', v_source_before, 'target_balance_before', v_target_before,
      'reason', trim(p_reason)
    ),
    jsonb_build_object(
      'source_balance_after', v_source_before - v_base_quantity,
      'target_balance_after', v_target_before + v_base_quantity,
      'transfer_document_id', v_doc_id, 'transfer_out_movement_id', v_out_id,
      'transfer_in_movement_id', v_in_id
    )
  );

  RETURN jsonb_build_object(
    'success', true, 'transferDocumentId', v_doc_id,
    'baseQuantity', v_base_quantity, 'sourceBalanceAfter', v_source_before - v_base_quantity,
    'targetBalanceAfter', v_target_before + v_base_quantity
  );
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_transfer_stock_atomic(UUID, UUID, UUID, UUID, UUID, NUMERIC, TEXT, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_transfer_stock_atomic(UUID, UUID, UUID, UUID, UUID, NUMERIC, TEXT, UUID) TO authenticated;

COMMIT;
