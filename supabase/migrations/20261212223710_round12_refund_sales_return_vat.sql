ALTER TABLE public.sales_returns
  ADD COLUMN IF NOT EXISTS net_refund_amount NUMERIC(15,2) NOT NULL DEFAULT 0.00,
  ADD COLUMN IF NOT EXISTS vat_refund_amount NUMERIC(15,2) NOT NULL DEFAULT 0.00;

ALTER TABLE public.sales_return_lines
  ADD COLUMN IF NOT EXISTS net_refund_amount NUMERIC(15,2) NOT NULL DEFAULT 0.00,
  ADD COLUMN IF NOT EXISTS vat_refund_amount NUMERIC(15,2) NOT NULL DEFAULT 0.00;

-- Existing rows were historically refunded net-only. Reconstruct the original
-- gross split from the immutable invoice line snapshots.
UPDATE public.sales_return_lines AS return_line
SET
  net_refund_amount = ROUND(
    return_line.returned_quantity * original_line.total_line_amount / NULLIF(original_line.entered_quantity, 0),
    2
  ),
  vat_refund_amount = ROUND(
    return_line.returned_quantity * original_line.vat_amount / NULLIF(original_line.entered_quantity, 0),
    2
  )
FROM public.sales_invoice_lines AS original_line
WHERE original_line.id = return_line.original_line_id
  AND original_line.entered_quantity > 0;

UPDATE public.sales_return_lines
SET total_refund = net_refund_amount + vat_refund_amount;

UPDATE public.sales_returns AS sales_return
SET
  net_refund_amount = line_totals.net_refund_amount,
  vat_refund_amount = line_totals.vat_refund_amount,
  total_refund_amount = line_totals.net_refund_amount + line_totals.vat_refund_amount
FROM (
  SELECT
    sales_return_id,
    ROUND(SUM(net_refund_amount), 2) AS net_refund_amount,
    ROUND(SUM(vat_refund_amount), 2) AS vat_refund_amount
  FROM public.sales_return_lines
  GROUP BY sales_return_id
) AS line_totals
WHERE sales_return.id = line_totals.sales_return_id;

ALTER TABLE public.sales_return_lines
  DROP CONSTRAINT IF EXISTS sales_return_lines_refund_split_consistent,
  ADD CONSTRAINT sales_return_lines_refund_split_consistent
    CHECK (total_refund = net_refund_amount + vat_refund_amount) NOT VALID;

ALTER TABLE public.sales_returns
  DROP CONSTRAINT IF EXISTS sales_returns_refund_split_consistent,
  ADD CONSTRAINT sales_returns_refund_split_consistent
    CHECK (total_refund_amount = net_refund_amount + vat_refund_amount) NOT VALID;

ALTER TABLE public.sales_return_lines VALIDATE CONSTRAINT sales_return_lines_refund_split_consistent;
ALTER TABLE public.sales_returns VALIDATE CONSTRAINT sales_returns_refund_split_consistent;

CREATE OR REPLACE FUNCTION public.rpc_process_sales_return_core(
    p_original_invoice_id UUID,
    p_return_date DATE,
    p_reason TEXT,
    p_refund_method VARCHAR,
    p_cashbox_id UUID,
    p_approved_by UUID,
    p_lines JSONB
) RETURNS JSONB
LANGUAGE plpgsql
AS $$
DECLARE
    v_inv RECORD;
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
BEGIN
    SELECT * INTO v_inv
    FROM public.sales_invoices
    WHERE id = p_original_invoice_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'فاتورة المبيعات الأصلية غير موجودة برقم: %', p_original_invoice_id;
    END IF;

    IF v_inv.status != 'APPROVED' THEN
        RAISE EXCEPTION 'لا يمكن عمل مرتجع إلا على فاتورة مبيعات معتمدة (الحالة الحالية: %)', v_inv.status;
    END IF;

    SELECT id INTO v_scrap_warehouse_id
    FROM public.warehouses
    WHERE organization_id = v_inv.organization_id
      AND is_scrap_yard = true
      AND is_active = true
    LIMIT 1;

    v_return_num := public.get_next_document_number(v_inv.organization_id, 'RET', 'RET');

    INSERT INTO public.sales_returns (
        organization_id,
        original_invoice_id,
        return_number,
        return_date,
        total_refund_amount,
        net_refund_amount,
        vat_refund_amount,
        reason,
        approved_by
    ) VALUES (
        v_inv.organization_id,
        v_inv.id,
        v_return_num,
        p_return_date,
        0.00,
        0.00,
        0.00,
        p_reason,
        p_approved_by
    ) RETURNING id INTO v_return_id;

    FOR v_item IN SELECT * FROM jsonb_array_elements(p_lines)
    LOOP
        v_item_returned_qty := (v_item->>'returned_qty')::NUMERIC(15,3);
        v_item_is_damaged := COALESCE((v_item->>'is_damaged')::BOOLEAN, false);

        IF v_item_returned_qty <= 0 THEN
            RAISE EXCEPTION 'كمية المرتجع يجب أن تكون أكبر من الصفر';
        END IF;

        SELECT * INTO v_orig_line
        FROM public.sales_invoice_lines
        WHERE id = (v_item->>'original_line_id')::UUID
          AND sales_invoice_id = p_original_invoice_id
        FOR UPDATE;

        IF NOT FOUND THEN
            RAISE EXCEPTION 'بند الفاتورة الأصلي غير موجود: %', (v_item->>'original_line_id');
        END IF;

        SELECT COALESCE(SUM(returned_quantity), 0) INTO v_already_returned
        FROM public.sales_return_lines
        WHERE original_line_id = v_orig_line.id
          AND reversal_of_line_id IS NULL;

        IF (v_already_returned + v_item_returned_qty) > v_orig_line.entered_quantity THEN
            RAISE EXCEPTION 'الكمية المرتجعة الإجمالية (%) تتجاوز الكمية المباعة الأصلية (%) للصنف: %',
                (v_already_returned + v_item_returned_qty), v_orig_line.entered_quantity, v_orig_line.product_name_snap;
        END IF;

        IF v_orig_line.entered_quantity > 0 THEN
            v_unit_historical_cost := v_orig_line.historical_cogs / v_orig_line.entered_quantity;
            v_line_net_refund := ROUND(
                v_item_returned_qty * v_orig_line.total_line_amount / v_orig_line.entered_quantity,
                2
            );
            v_line_vat_refund := ROUND(
                v_item_returned_qty * v_orig_line.vat_amount / v_orig_line.entered_quantity,
                2
            );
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
            sales_return_id,
            original_line_id,
            product_id,
            returned_quantity,
            unit_id,
            is_damaged,
            target_warehouse_id,
            historical_unit_cost,
            total_refund,
            net_refund_amount,
            vat_refund_amount
        ) VALUES (
            v_return_id,
            v_orig_line.id,
            v_orig_line.product_id,
            v_item_returned_qty,
            v_orig_line.entered_unit_id,
            v_item_is_damaged,
            v_target_wh_id,
            v_unit_historical_cost,
            v_line_refund,
            v_line_net_refund,
            v_line_vat_refund
        );

        INSERT INTO public.stock_movements (
            organization_id,
            warehouse_id,
            product_id,
            movement_type,
            quantity,
            unit_cost_allocated,
            source_doc_type,
            source_doc_id,
            created_by
        ) VALUES (
            v_inv.organization_id,
            v_target_wh_id,
            v_orig_line.product_id,
            'SALES_RETURN',
            v_item_returned_qty,
            v_unit_historical_cost,
            'SALES_RETURN',
            v_return_id,
            p_approved_by
        );

        IF NOT v_item_is_damaged THEN
            INSERT INTO public.inventory_cost_layers (
                organization_id,
                warehouse_id,
                product_id,
                initial_qty,
                remaining_qty,
                purchase_unit_price,
                landed_cost_unit,
                total_unit_cost,
                is_exhausted,
                received_at
            ) VALUES (
                v_inv.organization_id,
                v_target_wh_id,
                v_orig_line.product_id,
                v_item_returned_qty,
                v_item_returned_qty,
                v_unit_historical_cost,
                0.0000,
                v_unit_historical_cost,
                false,
                now()
            );
        END IF;
    END LOOP;

    UPDATE public.sales_returns
    SET
        total_refund_amount = v_total_refund,
        net_refund_amount = v_total_net_refund,
        vat_refund_amount = v_total_vat_refund
    WHERE id = v_return_id;

    IF p_refund_method = 'CREDIT' THEN
        IF v_inv.customer_id IS NOT NULL THEN
            UPDATE public.customers
            SET current_balance = current_balance - v_total_refund,
                updated_at = now()
            WHERE id = v_inv.customer_id;
        END IF;
    ELSIF p_refund_method = 'CASH' THEN
        IF p_cashbox_id IS NULL THEN
            RAISE EXCEPTION 'يجب تحديد الخزينة لصرف المرتجع النقدي';
        END IF;

        INSERT INTO public.cash_movements (
            organization_id,
            cashbox_id,
            movement_type,
            amount,
            source_doc_type,
            source_doc_id,
            notes,
            created_by
        ) VALUES (
            v_inv.organization_id,
            p_cashbox_id,
            'PAYMENT',
            v_total_refund,
            'SALES_RETURN',
            v_return_id,
            'رد نقدي لمرتجع مبيعات رقم ' || v_return_num || ' عن فاتورة ' || v_inv.invoice_number,
            p_approved_by
        );

        UPDATE public.cashboxes
        SET current_balance = current_balance - v_total_refund
        WHERE id = p_cashbox_id;
    END IF;

    INSERT INTO public.audit_logs (
        organization_id,
        user_id,
        action,
        entity_name,
        entity_id,
        new_values
    ) VALUES (
        v_inv.organization_id,
        p_approved_by,
        'SALES_RETURN',
        'sales_returns',
        v_return_id,
        jsonb_build_object(
            'return_number', v_return_num,
            'original_invoice_number', v_inv.invoice_number,
            'total_refund_amount', v_total_refund,
            'net_refund_amount', v_total_net_refund,
            'vat_refund_amount', v_total_vat_refund,
            'refund_method', p_refund_method
        )
    );

    RETURN jsonb_build_object(
        'success', true,
        'return_id', v_return_id,
        'return_number', v_return_num,
        'total_refund_amount', v_total_refund,
        'net_refund_amount', v_total_net_refund,
        'vat_refund_amount', v_total_vat_refund
    );
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_process_sales_return_core(UUID, DATE, TEXT, VARCHAR, UUID, UUID, JSONB)
    FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.populate_sales_return_reversal_split()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
    v_original_line public.sales_return_lines%ROWTYPE;
BEGIN
    IF NEW.reversal_of_line_id IS NULL THEN
        RETURN NEW;
    END IF;

    SELECT * INTO v_original_line
    FROM public.sales_return_lines
    WHERE id = NEW.reversal_of_line_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'بند المرتجع الأصلي لعكس الإلغاء غير موجود';
    END IF;

    NEW.net_refund_amount := -v_original_line.net_refund_amount;
    NEW.vat_refund_amount := -v_original_line.vat_refund_amount;
    NEW.total_refund := NEW.net_refund_amount + NEW.vat_refund_amount;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_populate_sales_return_reversal_split ON public.sales_return_lines;
CREATE TRIGGER trg_populate_sales_return_reversal_split
BEFORE INSERT ON public.sales_return_lines
FOR EACH ROW
EXECUTE FUNCTION public.populate_sales_return_reversal_split();
