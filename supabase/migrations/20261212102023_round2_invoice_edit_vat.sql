CREATE OR REPLACE FUNCTION public.rpc_edit_sales_invoice_core(
	p_invoice_id UUID,
	p_edited_by UUID,
	p_edit_reason TEXT,
	p_customer_id UUID,
	p_sub_customer_id UUID,
	p_warehouse_id UUID,
	p_invoice_date DATE,
	p_payment_type public.payment_type_enum,
	p_discount_amount NUMERIC,
	p_freight_charge NUMERIC,
	p_paid_amount NUMERIC,
	p_notes TEXT,
	p_lines JSONB
) RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
	v_inv RECORD;
	v_old_lines JSONB;
	v_old_status public.invoice_status_enum;
	v_old_remaining NUMERIC(15,2);
	v_old_paid NUMERIC(15,2);
	v_old_line RECORD;
	v_alloc RECORD;
	v_cashbox_id UUID;
	v_subtotal NUMERIC(15,2) := 0;
	v_global_discount NUMERIC(15,2) := 0;
	v_total NUMERIC(15,2);
	v_tax_amount NUMERIC(15,2) := 0;
	v_item JSONB;
	v_prod RECORD;
	v_settings JSONB;
	v_company_rate NUMERIC(5,2) := 14.00;
	v_line_total NUMERIC(15,2);
	v_discount_share NUMERIC(15,2);
	v_line_rate NUMERIC(5,2);
	v_line_vat NUMERIC(15,2);
BEGIN
	IF auth.uid() IS NULL OR auth.uid() <> p_edited_by THEN
		RAISE EXCEPTION 'يجب المصادقة باسم الموظف الحالي لتعديل الفاتورة';
	END IF;

	SELECT * INTO v_inv FROM public.sales_invoices WHERE id = p_invoice_id FOR UPDATE;
	IF NOT FOUND THEN RAISE EXCEPTION 'الفاتورة غير موجودة'; END IF;

	SELECT jsonb_agg(row_to_json(line)) INTO v_old_lines
	FROM public.sales_invoice_lines AS line
	WHERE line.sales_invoice_id = p_invoice_id;
	v_old_status := v_inv.status;
	v_old_remaining := v_inv.remaining_balance;
	v_old_paid := v_inv.paid_amount;

	SELECT settings INTO v_settings
	FROM public.organizations
	WHERE id = v_inv.organization_id;

	SELECT COALESCE(
		(
			SELECT (rate_entry->>'rate')::NUMERIC(5,2)
			FROM jsonb_array_elements(COALESCE(v_settings->'vat_rates', '[]'::JSONB)) AS rate_entry
			WHERE (rate_entry->>'effective_from')::DATE <= p_invoice_date
			ORDER BY (rate_entry->>'effective_from')::DATE DESC
			LIMIT 1
		),
		COALESCE(NULLIF(v_settings->>'vat_rate', '')::NUMERIC(5,2), 14.00)
	) INTO v_company_rate;

	IF v_old_status IN ('APPROVED', 'COMPLETED') THEN
		FOR v_old_line IN
			SELECT * FROM public.sales_invoice_lines WHERE sales_invoice_id = p_invoice_id
		LOOP
			FOR v_alloc IN
				SELECT * FROM public.cost_allocations WHERE sales_invoice_line_id = v_old_line.id
			LOOP
				UPDATE public.inventory_cost_layers
				SET remaining_qty = remaining_qty + v_alloc.quantity_consumed,
						is_exhausted = false
				WHERE id = v_alloc.cost_layer_id;
			END LOOP;
			DELETE FROM public.cost_allocations WHERE sales_invoice_line_id = v_old_line.id;

			IF NOT COALESCE(v_inv.is_direct_dropship, false) THEN
				INSERT INTO public.stock_movements (
					organization_id, warehouse_id, product_id, movement_type, quantity,
					unit_cost_allocated, source_doc_type, source_doc_id, created_by
				) VALUES (
					v_inv.organization_id, v_inv.warehouse_id, v_old_line.product_id, 'ADJUSTMENT_ADD',
					v_old_line.base_quantity,
					CASE WHEN v_old_line.base_quantity > 0 THEN v_old_line.historical_cogs / v_old_line.base_quantity ELSE 0 END,
					'INVOICE_EDIT_REVERSAL', v_inv.id, p_edited_by
				);
			END IF;
		END LOOP;

		IF v_inv.customer_id IS NOT NULL AND v_old_remaining <> 0 THEN
			UPDATE public.customers
			SET current_balance = current_balance - v_old_remaining, updated_at = now()
			WHERE id = v_inv.customer_id;
		END IF;

		IF v_old_paid > 0 THEN
			SELECT id INTO v_cashbox_id
			FROM public.cashboxes
			WHERE branch_id = v_inv.branch_id AND type = 'CASH' AND is_active = true
			LIMIT 1;
			IF v_cashbox_id IS NOT NULL THEN
				INSERT INTO public.cash_movements (
					organization_id, cashbox_id, movement_type, amount,
					source_doc_type, source_doc_id, notes, created_by
				) VALUES (
					v_inv.organization_id, v_cashbox_id, 'PAYMENT', v_old_paid,
					'INVOICE_EDIT_REVERSAL', v_inv.id,
					'عكس تحصيل سابق لتعديل الفاتورة ' || v_inv.invoice_number, p_edited_by
				);
				UPDATE public.cashboxes
				SET current_balance = current_balance - v_old_paid
				WHERE id = v_cashbox_id;
			END IF;
		END IF;
	END IF;

	SELECT COALESCE(SUM((line_item->>'total_line_amount')::NUMERIC(15,2)), 0)
	INTO v_subtotal
	FROM jsonb_array_elements(p_lines) AS line_item;
	v_global_discount := LEAST(
		GREATEST(COALESCE(p_discount_amount, 0), 0),
		GREATEST(v_subtotal, 0)
	);
	v_tax_amount := 0;

	PERFORM set_config('app.invoice_edit', 'on', true);
	DELETE FROM public.sales_invoice_lines WHERE sales_invoice_id = p_invoice_id;

	FOR v_item IN SELECT * FROM jsonb_array_elements(p_lines)
	LOOP
		SELECT id, name_ar, COALESCE(vat_exempt, false) AS vat_exempt, vat_rate_override
		INTO v_prod
		FROM public.products
		WHERE id = (v_item->>'product_id')::UUID;
		IF NOT FOUND THEN RAISE EXCEPTION 'أحد الأصناف غير موجود'; END IF;

		v_line_total := (v_item->>'total_line_amount')::NUMERIC(15,2);
		v_discount_share := CASE
			WHEN v_subtotal > 0 THEN v_global_discount * GREATEST(v_line_total, 0) / v_subtotal
			ELSE 0
		END;
		v_line_rate := CASE
			WHEN v_prod.vat_exempt THEN 0
			ELSE COALESCE(v_prod.vat_rate_override, v_company_rate)
		END;
		v_line_vat := ROUND(
			GREATEST(0, v_line_total - v_discount_share) * v_line_rate / 100,
			2
		);
		v_tax_amount := v_tax_amount + v_line_vat;

		INSERT INTO public.sales_invoice_lines (
			sales_invoice_id, product_id, product_name_snap, entered_quantity, entered_unit_id,
			conversion_factor, base_quantity, unit_price_snap, line_discount, total_line_amount,
			bars_count, weight_kg, is_scrap, scrap_reason, custom_price_override,
			vat_rate_snap, vat_amount
		) VALUES (
			p_invoice_id,
			v_prod.id,
			COALESCE(v_item->>'product_name_snap', v_prod.name_ar),
			(v_item->>'entered_quantity')::NUMERIC(15,3),
			(v_item->>'entered_unit_id')::UUID,
			COALESCE((v_item->>'conversion_factor')::NUMERIC(18,6), 1.0),
			COALESCE((v_item->>'base_quantity')::NUMERIC(15,3), (v_item->>'entered_quantity')::NUMERIC(15,3)),
			(v_item->>'unit_price_snap')::NUMERIC(15,2),
			COALESCE((v_item->>'line_discount')::NUMERIC(15,2), 0),
			v_line_total,
			NULLIF(v_item->>'bars_count', '')::INTEGER,
			NULLIF(v_item->>'weight_kg', '')::NUMERIC(15,3),
			COALESCE((v_item->>'is_scrap')::BOOLEAN, false),
			NULLIF(v_item->>'scrap_reason', ''),
			COALESCE((v_item->>'custom_price_override')::BOOLEAN, false),
			v_line_rate,
			v_line_vat
		);
	END LOOP;

	v_total := GREATEST(
		0,
		v_subtotal - COALESCE(p_discount_amount, 0) + COALESCE(p_freight_charge, 0) + v_tax_amount
	);

	UPDATE public.sales_invoices
	SET customer_id = p_customer_id,
			sub_customer_id = p_sub_customer_id,
			warehouse_id = p_warehouse_id,
			invoice_date = p_invoice_date,
			payment_type = p_payment_type,
			subtotal = v_subtotal,
			discount_amount = COALESCE(p_discount_amount, 0),
			freight_charge = COALESCE(p_freight_charge, 0),
			tax_amount = v_tax_amount,
			vat_rate = v_company_rate,
			total_amount = v_total,
			paid_amount = COALESCE(p_paid_amount, 0),
			notes = p_notes,
			status = CASE WHEN v_old_status IN ('APPROVED', 'COMPLETED') THEN 'DRAFT' ELSE v_old_status END,
			last_edited_by = p_edited_by,
			last_edited_at = now(),
			edit_reason = p_edit_reason,
			updated_at = now()
	WHERE id = p_invoice_id;

	IF v_old_status IN ('APPROVED', 'COMPLETED') THEN
		PERFORM public.rpc_approve_sales_invoice(p_invoice_id, p_edited_by);
	END IF;

	INSERT INTO public.audit_logs (
		organization_id, user_id, action, entity_name, entity_id, old_values, new_values
	) VALUES (
		v_inv.organization_id, p_edited_by, 'EDIT_INVOICE', 'sales_invoices', p_invoice_id,
		jsonb_build_object('header', row_to_json(v_inv), 'lines', COALESCE(v_old_lines, '[]'::JSONB)),
		jsonb_build_object('reason', p_edit_reason, 'new_total', v_total, 'new_paid', p_paid_amount, 'lines', p_lines)
	);

	RETURN jsonb_build_object('success', true, 'invoice_id', p_invoice_id, 'new_total', v_total);
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_edit_sales_invoice_core(
	UUID, UUID, TEXT, UUID, UUID, UUID, DATE, public.payment_type_enum,
	NUMERIC, NUMERIC, NUMERIC, TEXT, JSONB
) FROM PUBLIC, anon, authenticated;
