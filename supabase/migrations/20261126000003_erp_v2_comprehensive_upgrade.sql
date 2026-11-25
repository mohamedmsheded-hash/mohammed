-- ==============================================================================
-- 20261126000003_erp_v2_comprehensive_upgrade.sql
-- Full Upgrade implementing all 11 core requirements + 43-point specification:
--   1. Profile backfill + PIN + granular JSON permissions
--   2. Org branding ('شركه شديد') + flexible settings (shifts, dropship, negative stock, WhatsApp API)
--   3. Customer Parent-Child hierarchy (parent pulls & credit limits)
--   4. Two-way Supplier transactions (returns, scrap/barter out, advances, bonuses)
--   5. Dual-unit product & invoice lines (weight_kg, bars_count, scrap override)
--   6. Reservations (non-deducting stock!) + QR tokens + partial/full fulfillment
--   7. Full Invoice Editing RPC with delta recalculation + immutable audit snapshot
--   8. Partial & full payment receipts + split payments + dynamic payment methods + image proofs
--   9. Quotations + Monthly/Period Inventory Snapshots + RLS completeness + Storage bucket
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- 1. PROFILES BACKFILL & PERMISSIONS UPGRADE
-- ------------------------------------------------------------------------------
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS national_id VARCHAR(20),
  ADD COLUMN IF NOT EXISTS pin_code VARCHAR(12),
  ADD COLUMN IF NOT EXISTS permissions_json JSONB NOT NULL DEFAULT '{}'::jsonb;

-- Backfill any existing auth.users that do not yet have a profile row
INSERT INTO public.profiles (
  id, organization_id, branch_id, full_name, role_code, phone, max_discount_pct, is_active, permissions_json
)
SELECT
  u.id,
  'a0000000-0000-0000-0000-000000000001'::UUID,
  'b0000000-0000-0000-0000-000000000001'::UUID,
  COALESCE(NULLIF(u.raw_user_meta_data->>'full_name', ''), split_part(u.email, '@', 1), 'مدير النظام'),
  'ADMIN',
  NULL,
  100.00,
  true,
  '{
    "sales_create": true, "sales_approve": true, "sales_edit": true, "sales_discount": true, "sales_cancel": true,
    "qr_scan_reservation": true, "scrap_custom_price": true,
    "purchases_create": true, "purchases_weighbridge": true, "purchases_landed_cost": true,
    "inventory_dispatch": true, "inventory_transfer": true, "inventory_adjust": true, "inventory_scrap_access": true,
    "finance_receipt": true, "finance_payment": true, "finance_close_shift": true, "finance_view_ledger": true, "finance_verify_transfers": true,
    "pricing_edit": true, "pricing_add_product": true,
    "reports_view_profit": true, "reports_view_debts": true, "reports_export_excel": true,
    "admin_manage_users": true, "admin_system_settings": true
  }'::jsonb
FROM auth.users u
WHERE NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = u.id);

-- Update handle_new_auth_user to also set default full admin permissions if role_code = ADMIN
CREATE OR REPLACE FUNCTION public.handle_new_auth_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_organization_id UUID;
  v_branch_id UUID;
  v_full_name TEXT;
  v_role_code TEXT;
BEGIN
  v_organization_id := COALESCE(
    NULLIF(NEW.raw_user_meta_data->>'organization_id', '')::UUID,
    'a0000000-0000-0000-0000-000000000001'::UUID
  );
  v_branch_id := COALESCE(
    NULLIF(NEW.raw_user_meta_data->>'branch_id', '')::UUID,
    'b0000000-0000-0000-0000-000000000001'::UUID
  );
  v_full_name := COALESCE(NULLIF(NEW.raw_user_meta_data->>'full_name', ''), split_part(NEW.email, '@', 1));
  v_role_code := COALESCE(NULLIF(UPPER(NEW.raw_user_meta_data->>'role_code'), ''), 'STAFF');

  INSERT INTO public.profiles (
    id, organization_id, branch_id, full_name, role_code, phone, max_discount_pct, is_active
  ) VALUES (
    NEW.id, v_organization_id, v_branch_id, v_full_name, v_role_code, NULL, 0, true
  )
  ON CONFLICT (id) DO UPDATE SET
    organization_id = EXCLUDED.organization_id,
    branch_id = EXCLUDED.branch_id,
    full_name = EXCLUDED.full_name,
    is_active = true;

  RETURN NEW;
END;
$$;

-- ------------------------------------------------------------------------------
-- 2. ORGANIZATION BRANDING & SYSTEM SETTINGS
-- ------------------------------------------------------------------------------
UPDATE public.organizations
SET
  name_ar = 'شركه شديد لتجارة مواد البناء',
  settings = jsonb_build_object(
    'hotline', '01012345678',
    'whatsapp', '201012345678',
    'address', 'المنطقة الصناعية - طريق الواحات',
    'shift_mode', 'FLEXIBLE',
    'allow_direct_dropship', true,
    'prevent_sell_below_cost', true,
    'default_print_mode', 'A4',
    'whatsapp_api_mode', 'WA_LINK',
    'whatsapp_api_url', '',
    'whatsapp_api_token', '',
    'auto_backup_reminder_days', 7
  ) || COALESCE(settings, '{}'::jsonb)
WHERE id = 'a0000000-0000-0000-0000-000000000001';

-- ------------------------------------------------------------------------------
-- 3. CUSTOMER PARENT-CHILD HIERARCHY (Req #11)
-- ------------------------------------------------------------------------------
ALTER TABLE public.customers
  ADD COLUMN IF NOT EXISTS parent_customer_id UUID REFERENCES public.customers(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS sub_credit_limit NUMERIC(15,2) NOT NULL DEFAULT 0.00,
  ADD COLUMN IF NOT EXISTS sub_period_type VARCHAR(20) NOT NULL DEFAULT 'MONTHLY',
  ADD COLUMN IF NOT EXISTS invoice_print_preference VARCHAR(30) NOT NULL DEFAULT 'PARENT_AND_SUB',
  ADD COLUMN IF NOT EXISTS customer_tier VARCHAR(30) NOT NULL DEFAULT 'RETAIL';

CREATE INDEX IF NOT EXISTS idx_customers_parent ON public.customers(parent_customer_id);

-- ------------------------------------------------------------------------------
-- 4. PRODUCTS MULTI-TIER PRICING & SCRAP / DUAL UNITS (Req #6, #10)
-- ------------------------------------------------------------------------------
ALTER TABLE public.products
  ADD COLUMN IF NOT EXISTS wholesale_price NUMERIC(15,2) NOT NULL DEFAULT 0.00,
  ADD COLUMN IF NOT EXISTS super_wholesale_price NUMERIC(15,2) NOT NULL DEFAULT 0.00,
  ADD COLUMN IF NOT EXISTS vip_price NUMERIC(15,2) NOT NULL DEFAULT 0.00,
  ADD COLUMN IF NOT EXISTS default_warehouse_id UUID REFERENCES public.warehouses(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS bars_per_ton NUMERIC(10,3);

UPDATE public.products
SET
  wholesale_price = ROUND(current_sale_price * 0.985, 2),
  super_wholesale_price = ROUND(current_sale_price * 0.97, 2),
  vip_price = ROUND(current_sale_price * 0.96, 2)
WHERE wholesale_price = 0;

-- ------------------------------------------------------------------------------
-- 5. RESERVATIONS (NON-DEDUCTING STOCK) & QR CODES (Req #3, #5, #8)
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.reservations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE RESTRICT,
  branch_id UUID NOT NULL REFERENCES public.branches(id) ON DELETE RESTRICT,
  warehouse_id UUID NOT NULL REFERENCES public.warehouses(id) ON DELETE RESTRICT,
  reservation_number VARCHAR(50) NOT NULL,
  qr_token UUID NOT NULL UNIQUE DEFAULT gen_random_uuid(),
  customer_id UUID REFERENCES public.customers(id) ON DELETE RESTRICT,
  sub_customer_id UUID REFERENCES public.customers(id) ON DELETE SET NULL,
  reservation_date DATE NOT NULL DEFAULT CURRENT_DATE,
  expiry_date DATE,
  status VARCHAR(30) NOT NULL DEFAULT 'RESERVED' CHECK (status IN ('DRAFT', 'RESERVED', 'PARTIAL_DELIVERY', 'COMPLETED', 'CANCELLED')),
  subtotal NUMERIC(15,2) NOT NULL DEFAULT 0.00,
  discount_amount NUMERIC(15,2) NOT NULL DEFAULT 0.00,
  freight_charge NUMERIC(15,2) NOT NULL DEFAULT 0.00,
  total_amount NUMERIC(15,2) NOT NULL DEFAULT 0.00,
  paid_amount NUMERIC(15,2) NOT NULL DEFAULT 0.00,
  remaining_amount NUMERIC(15,2) GENERATED ALWAYS AS (total_amount - paid_amount) STORED,
  cancel_reason TEXT,
  cancelled_by UUID REFERENCES public.profiles(id) ON DELETE RESTRICT,
  cancelled_at TIMESTAMPTZ,
  refund_mode VARCHAR(30),
  notes TEXT,
  created_by UUID NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_reservation_num UNIQUE (organization_id, reservation_number)
);

CREATE TABLE IF NOT EXISTS public.reservation_lines (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  reservation_id UUID NOT NULL REFERENCES public.reservations(id) ON DELETE CASCADE,
  product_id UUID NOT NULL REFERENCES public.products(id) ON DELETE RESTRICT,
  product_name_snap VARCHAR(200) NOT NULL,
  entered_quantity NUMERIC(15,3) NOT NULL CHECK (entered_quantity > 0),
  entered_unit_id UUID NOT NULL REFERENCES public.units(id) ON DELETE RESTRICT,
  conversion_factor NUMERIC(18,6) NOT NULL DEFAULT 1.000000,
  base_quantity NUMERIC(15,3) NOT NULL CHECK (base_quantity > 0),
  fulfilled_base_qty NUMERIC(15,3) NOT NULL DEFAULT 0.000 CHECK (fulfilled_base_qty >= 0),
  bars_count INTEGER,
  weight_kg NUMERIC(15,3),
  unit_price_snap NUMERIC(15,2) NOT NULL CHECK (unit_price_snap >= 0),
  line_discount NUMERIC(15,2) NOT NULL DEFAULT 0.00,
  total_line_amount NUMERIC(15,2) NOT NULL,
  is_scrap BOOLEAN NOT NULL DEFAULT false,
  scrap_reason TEXT
);

CREATE INDEX IF NOT EXISTS idx_reservations_org_date ON public.reservations(organization_id, reservation_date, status);
CREATE INDEX IF NOT EXISTS idx_reservations_qr ON public.reservations(qr_token);
CREATE INDEX IF NOT EXISTS idx_reservation_lines_res ON public.reservation_lines(reservation_id);

-- ------------------------------------------------------------------------------
-- 6. SALES INVOICES & LINES ENHANCEMENTS (Req #5, #6, #7, #8, #10, #11)
-- ------------------------------------------------------------------------------
ALTER TABLE public.sales_invoices
  ADD COLUMN IF NOT EXISTS sub_customer_id UUID REFERENCES public.customers(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS print_customer_mode VARCHAR(30) NOT NULL DEFAULT 'PARENT_AND_SUB',
  ADD COLUMN IF NOT EXISTS source_reservation_id UUID REFERENCES public.reservations(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS qr_token UUID NOT NULL DEFAULT gen_random_uuid(),
  ADD COLUMN IF NOT EXISTS payment_method_id UUID,
  ADD COLUMN IF NOT EXISTS is_direct_dropship BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS cancel_reason TEXT,
  ADD COLUMN IF NOT EXISTS cancelled_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS cancelled_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS last_edited_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS last_edited_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS edit_reason TEXT;

ALTER TABLE public.sales_invoice_lines
  ADD COLUMN IF NOT EXISTS bars_count INTEGER,
  ADD COLUMN IF NOT EXISTS weight_kg NUMERIC(15,3),
  ADD COLUMN IF NOT EXISTS is_scrap BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS scrap_reason TEXT,
  ADD COLUMN IF NOT EXISTS custom_price_override BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS source_reservation_line_id UUID REFERENCES public.reservation_lines(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_sales_invoices_qr ON public.sales_invoices(qr_token);
CREATE INDEX IF NOT EXISTS idx_sales_invoices_res ON public.sales_invoices(source_reservation_id);

-- ------------------------------------------------------------------------------
-- 7. DYNAMIC PAYMENT METHODS & VERIFICATION PROOFS (Req #4, #9)
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.payment_methods (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE RESTRICT,
  code VARCHAR(40) NOT NULL,
  name_ar VARCHAR(120) NOT NULL,
  method_type VARCHAR(30) NOT NULL DEFAULT 'CUSTOM' CHECK (method_type IN ('CASH', 'BANK_TRANSFER', 'INSTAPAY', 'WALLET', 'CHEQUE', 'CREDIT', 'CUSTOM')),
  cashbox_id UUID REFERENCES public.cashboxes(id) ON DELETE SET NULL,
  requires_proof_image BOOLEAN NOT NULL DEFAULT false,
  requires_verification BOOLEAN NOT NULL DEFAULT false,
  account_details TEXT,
  is_active BOOLEAN NOT NULL DEFAULT true,
  sort_order INTEGER NOT NULL DEFAULT 10,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_pay_method_code UNIQUE (organization_id, code)
);

-- Seed default payment methods for default org dynamically referencing existing cashboxes
INSERT INTO public.payment_methods (organization_id, code, name_ar, method_type, cashbox_id, requires_proof_image, requires_verification, account_details, sort_order)
SELECT
  'a0000000-0000-0000-0000-000000000001'::UUID,
  v.code,
  v.name_ar,
  v.method_type,
  CASE WHEN v.box_type = 'BANK'
    THEN COALESCE((SELECT id FROM public.cashboxes WHERE organization_id = 'a0000000-0000-0000-0000-000000000001' AND type = 'BANK' LIMIT 1), (SELECT id FROM public.cashboxes WHERE organization_id = 'a0000000-0000-0000-0000-000000000001' LIMIT 1))
    ELSE (SELECT id FROM public.cashboxes WHERE organization_id = 'a0000000-0000-0000-0000-000000000001' AND type = 'CASH' LIMIT 1)
  END,
  v.requires_proof_image,
  v.requires_verification,
  v.account_details,
  v.sort_order
FROM (VALUES
  ('CASH', 'نقدي (كاش)', 'CASH', 'CASH', false, false, 'الخزينة النقدية الرئيسية', 1),
  ('INSTAPAY', 'تحويل إنستاباي (InstaPay)', 'INSTAPAY', 'BANK', true, true, 'حساب إنستاباي المعتمد - يرجى إرفاق صورة التحويل', 2),
  ('BANK_TRANSFER', 'تحويل بنكي (البنك الأهلي)', 'BANK_TRANSFER', 'BANK', true, true, 'رقم الحساب / IBAN البنك الأهلي المصري', 3),
  ('WALLET', 'محفظة إلكترونية (فودافون / أورانج كاش)', 'WALLET', 'CASH', true, true, 'رقم المحفظة 01012345678', 4),
  ('CHEQUE', 'شيك بنكي', 'CHEQUE', 'BANK', true, true, 'صورة الشيك وتاريخ الاستحقاق', 5)
) AS v(code, name_ar, method_type, box_type, requires_proof_image, requires_verification, account_details, sort_order)
ON CONFLICT (organization_id, code) DO NOTHING;

ALTER TABLE public.receipts
  ADD COLUMN IF NOT EXISTS reservation_id UUID REFERENCES public.reservations(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS sales_invoice_id UUID REFERENCES public.sales_invoices(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS payment_method_id UUID REFERENCES public.payment_methods(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS total_required_snapshot NUMERIC(15,2),
  ADD COLUMN IF NOT EXISTS previously_paid_snapshot NUMERIC(15,2),
  ADD COLUMN IF NOT EXISTS remaining_after_snapshot NUMERIC(15,2),
  ADD COLUMN IF NOT EXISTS proof_image_url TEXT,
  ADD COLUMN IF NOT EXISTS verification_status VARCHAR(25) NOT NULL DEFAULT 'APPROVED' CHECK (verification_status IN ('PENDING_REVIEW', 'APPROVED', 'REJECTED')),
  ADD COLUMN IF NOT EXISTS verified_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS verified_at TIMESTAMPTZ;

CREATE TABLE IF NOT EXISTS public.receipt_payment_splits (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  receipt_id UUID NOT NULL REFERENCES public.receipts(id) ON DELETE CASCADE,
  payment_method_id UUID REFERENCES public.payment_methods(id) ON DELETE SET NULL,
  payment_method_name VARCHAR(120) NOT NULL,
  cashbox_id UUID REFERENCES public.cashboxes(id) ON DELETE RESTRICT,
  amount NUMERIC(15,2) NOT NULL CHECK (amount > 0),
  proof_image_url TEXT,
  reference_no VARCHAR(100)
);

-- ------------------------------------------------------------------------------
-- 8. TWO-WAY SUPPLIER TRANSACTIONS (Req #1)
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.supplier_transactions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE RESTRICT,
  supplier_id UUID NOT NULL REFERENCES public.suppliers(id) ON DELETE RESTRICT,
  warehouse_id UUID REFERENCES public.warehouses(id) ON DELETE RESTRICT,
  cashbox_id UUID REFERENCES public.cashboxes(id) ON DELETE RESTRICT,
  tx_number VARCHAR(50) NOT NULL,
  tx_type VARCHAR(30) NOT NULL CHECK (tx_type IN ('SUPPLIER_RETURN', 'SCRAP_BARTER_OUT', 'ADVANCE_PAYMENT', 'BONUS_CREDIT')),
  tx_date DATE NOT NULL DEFAULT CURRENT_DATE,
  total_amount NUMERIC(15,2) NOT NULL DEFAULT 0.00,
  notes TEXT,
  created_by UUID NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_supplier_tx_num UNIQUE (organization_id, tx_number)
);

CREATE TABLE IF NOT EXISTS public.supplier_transaction_lines (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  supplier_transaction_id UUID NOT NULL REFERENCES public.supplier_transactions(id) ON DELETE CASCADE,
  product_id UUID NOT NULL REFERENCES public.products(id) ON DELETE RESTRICT,
  product_name_snap VARCHAR(200) NOT NULL,
  quantity NUMERIC(15,3) NOT NULL CHECK (quantity > 0),
  unit_id UUID NOT NULL REFERENCES public.units(id) ON DELETE RESTRICT,
  unit_price NUMERIC(15,2) NOT NULL CHECK (unit_price >= 0),
  total_line_amount NUMERIC(15,2) NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_supplier_tx_sup ON public.supplier_transactions(supplier_id, tx_date);

-- ------------------------------------------------------------------------------
-- 9. QUOTATIONS & INVENTORY SNAPSHOTS (Req #2, #34)
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.quotations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE RESTRICT,
  quote_number VARCHAR(50) NOT NULL,
  customer_id UUID REFERENCES public.customers(id) ON DELETE SET NULL,
  customer_name_snap VARCHAR(150) NOT NULL,
  quote_date DATE NOT NULL DEFAULT CURRENT_DATE,
  expiry_date DATE NOT NULL,
  status VARCHAR(25) NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'EXPIRED', 'CONVERTED_INVOICE', 'CONVERTED_RESERVATION', 'REJECTED')),
  total_amount NUMERIC(15,2) NOT NULL DEFAULT 0.00,
  converted_doc_number VARCHAR(50),
  items_summary TEXT,
  lines_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  notes TEXT,
  created_by UUID NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_quote_num UNIQUE (organization_id, quote_number)
);

CREATE TABLE IF NOT EXISTS public.inventory_snapshots (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE RESTRICT,
  snapshot_title VARCHAR(150) NOT NULL,
  period_type VARCHAR(20) NOT NULL CHECK (period_type IN ('DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY', 'CUSTOM')),
  period_start DATE NOT NULL,
  period_end DATE NOT NULL,
  summary_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  lines_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_by UUID NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ------------------------------------------------------------------------------
-- 10. UPDATED ATOMIC RPCs (APPROVE, EDIT, CONVERT RESERVATION, SUPPLIER TWO-WAY)
-- ------------------------------------------------------------------------------

-- 10A. Enhanced Approve Invoice (Supports Direct Dropship & Partial/Full Reservation Fulfillment)
CREATE OR REPLACE FUNCTION public.rpc_approve_sales_invoice(
  p_invoice_id UUID,
  p_approved_by UUID
) RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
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
  v_all_fulfilled BOOLEAN;
BEGIN
  SELECT * INTO v_inv FROM sales_invoices WHERE id = p_invoice_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'الفاتورة غير موجودة'; END IF;
  IF v_inv.status NOT IN ('DRAFT', 'PENDING_APPROVAL') THEN
    RAISE EXCEPTION 'لا يمكن اعتماد الفاتورة لأن حالتها الحالية هي: %', v_inv.status;
  END IF;

  SELECT allow_negative_stock INTO v_org_allow_negative FROM organizations WHERE id = v_inv.organization_id;

  FOR v_line IN SELECT * FROM sales_invoice_lines WHERE sales_invoice_id = p_invoice_id FOR UPDATE
  LOOP
    v_needed := v_line.base_quantity;
    v_line_cogs := 0.00;

    IF COALESCE(v_inv.is_direct_dropship, false) THEN
      SELECT replacement_cost INTO v_prod FROM products WHERE id = v_line.product_id;
      v_line_cogs := COALESCE(v_prod.replacement_cost, 0) * v_line.base_quantity;
    ELSE
      FOR v_layer IN
        SELECT * FROM inventory_cost_layers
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

        INSERT INTO cost_allocations (sales_invoice_line_id, cost_layer_id, quantity_consumed, unit_cost_applied, total_cost)
        VALUES (v_line.id, v_layer.id, v_take, v_layer.total_unit_cost, v_take * v_layer.total_unit_cost);

        UPDATE inventory_cost_layers
        SET remaining_qty = remaining_qty - v_take,
            is_exhausted = (remaining_qty - v_take <= 0)
        WHERE id = v_layer.id;

        v_needed := v_needed - v_take;
      END LOOP;

      IF v_needed > 0 AND NOT COALESCE(v_org_allow_negative, false) THEN
        RAISE EXCEPTION 'رصيد الصنف غير كافٍ في المخزن المعتمد. العجز المتبقي: % بوحدة الأساس', v_needed;
      END IF;

      -- Fallback cost for negative portion when allow_negative_stock is enabled
      IF v_needed > 0 THEN
        SELECT replacement_cost INTO v_prod FROM products WHERE id = v_line.product_id;
        v_line_cogs := v_line_cogs + (v_needed * COALESCE(v_prod.replacement_cost, 0));
      END IF;

      -- Append-only physical deduction happens ONLY NOW on final approved sales invoice!
      INSERT INTO stock_movements (
        organization_id, warehouse_id, product_id, movement_type, quantity,
        unit_cost_allocated, source_doc_type, source_doc_id, created_by
      ) VALUES (
        v_inv.organization_id,
        v_inv.warehouse_id,
        v_line.product_id,
        CASE WHEN COALESCE(v_line.is_scrap, false) THEN 'SCRAP_ISSUE'::movement_type_enum ELSE 'SALES_ISSUE'::movement_type_enum END,
        -v_line.base_quantity,
        CASE WHEN v_line.base_quantity > 0 THEN v_line_cogs / v_line.base_quantity ELSE 0 END,
        'SALES_INVOICE',
        v_inv.id,
        p_approved_by
      );
    END IF;

    UPDATE sales_invoice_lines SET historical_cogs = v_line_cogs WHERE id = v_line.id;
    v_total_cogs := v_total_cogs + v_line_cogs;

    -- If linked to a reservation line, update fulfilled_base_qty
    IF v_line.source_reservation_line_id IS NOT NULL THEN
      UPDATE reservation_lines
      SET fulfilled_base_qty = LEAST(base_quantity, fulfilled_base_qty + v_line.base_quantity)
      WHERE id = v_line.source_reservation_line_id;
    END IF;
  END LOOP;

  -- Update source reservation overall status if applicable
  IF v_inv.source_reservation_id IS NOT NULL THEN
    SELECT NOT EXISTS (
      SELECT 1 FROM reservation_lines
      WHERE reservation_id = v_inv.source_reservation_id AND fulfilled_base_qty < base_quantity
    ) INTO v_all_fulfilled;

    UPDATE reservations
    SET status = CASE WHEN v_all_fulfilled THEN 'COMPLETED' ELSE 'PARTIAL_DELIVERY' END,
        updated_at = now()
    WHERE id = v_inv.source_reservation_id AND status <> 'CANCELLED';
  END IF;

  -- Update billing customer balance (parent customer receives charge)
  IF v_inv.customer_id IS NOT NULL THEN
    UPDATE customers
    SET current_balance = current_balance + v_inv.remaining_balance,
        updated_at = now()
    WHERE id = v_inv.customer_id;
  END IF;

  -- Cash movement if immediate payment > 0
  IF v_inv.paid_amount > 0 THEN
    IF v_inv.payment_method_id IS NOT NULL THEN
      SELECT cashbox_id INTO v_default_cashbox_id FROM payment_methods WHERE id = v_inv.payment_method_id;
    END IF;
    IF v_default_cashbox_id IS NULL THEN
      SELECT id INTO v_default_cashbox_id FROM cashboxes WHERE branch_id = v_inv.branch_id AND type = 'CASH' AND is_active = true LIMIT 1;
    END IF;
    IF v_default_cashbox_id IS NOT NULL THEN
      INSERT INTO cash_movements (organization_id, cashbox_id, movement_type, amount, source_doc_type, source_doc_id, notes, created_by)
      VALUES (v_inv.organization_id, v_default_cashbox_id, 'RECEIPT', v_inv.paid_amount, 'SALES_INVOICE', v_inv.id, 'تحصيل فوري لفاتورة ' || v_inv.invoice_number, p_approved_by);

      UPDATE cashboxes SET current_balance = current_balance + v_inv.paid_amount WHERE id = v_default_cashbox_id;
    END IF;
  END IF;

  UPDATE sales_invoices
  SET status = 'APPROVED', approved_by = p_approved_by, approved_at = now(), updated_at = now()
  WHERE id = p_invoice_id;

  INSERT INTO audit_logs (organization_id, user_id, action, entity_name, entity_id, new_values)
  VALUES (v_inv.organization_id, p_approved_by, 'APPROVE', 'sales_invoices', v_inv.id,
    jsonb_build_object('invoice_number', v_inv.invoice_number, 'total_amount', v_inv.total_amount, 'historical_cogs', v_total_cogs));

  RETURN jsonb_build_object('success', true, 'invoice_id', v_inv.id, 'invoice_number', v_inv.invoice_number, 'status', 'APPROVED', 'historical_cogs', v_total_cogs);
END;
$$;

-- 10B. Edit ANY Sales Invoice (Draft or Approved) with compensating stock/ledger reversal & audit snapshot (Req #7)
CREATE OR REPLACE FUNCTION public.rpc_edit_sales_invoice(
  p_invoice_id UUID,
  p_edited_by UUID,
  p_edit_reason TEXT,
  p_customer_id UUID,
  p_sub_customer_id UUID,
  p_warehouse_id UUID,
  p_invoice_date DATE,
  p_payment_type payment_type_enum,
  p_discount_amount NUMERIC(15,2),
  p_freight_charge NUMERIC(15,2),
  p_paid_amount NUMERIC(15,2),
  p_notes TEXT,
  p_lines JSONB
) RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_inv RECORD;
  v_old_lines JSONB;
  v_old_status invoice_status_enum;
  v_old_remaining NUMERIC(15,2);
  v_old_paid NUMERIC(15,2);
  v_old_line RECORD;
  v_alloc RECORD;
  v_cashbox_id UUID;
  v_subtotal NUMERIC(15,2) := 0;
  v_total NUMERIC(15,2);
  v_item JSONB;
  v_prod RECORD;
BEGIN
  IF auth.uid() IS NULL OR auth.uid() <> p_edited_by THEN
    RAISE EXCEPTION 'يجب المصادقة باسم الموظف الحالي لتعديل الفاتورة';
  END IF;

  SELECT * INTO v_inv FROM sales_invoices WHERE id = p_invoice_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'الفاتورة غير موجودة'; END IF;

  SELECT jsonb_agg(row_to_json(l)) INTO v_old_lines FROM sales_invoice_lines l WHERE sales_invoice_id = p_invoice_id;
  v_old_status := v_inv.status;
  v_old_remaining := v_inv.remaining_balance;
  v_old_paid := v_inv.paid_amount;

  -- If previously APPROVED/COMPLETED, reverse previous accounting & stock effects atomically
  IF v_old_status IN ('APPROVED', 'COMPLETED') THEN
    FOR v_old_line IN SELECT * FROM sales_invoice_lines WHERE sales_invoice_id = p_invoice_id LOOP
      -- Restore FIFO layers consumed
      FOR v_alloc IN SELECT * FROM cost_allocations WHERE sales_invoice_line_id = v_old_line.id LOOP
        UPDATE inventory_cost_layers
        SET remaining_qty = remaining_qty + v_alloc.quantity_consumed,
            is_exhausted = false
        WHERE id = v_alloc.cost_layer_id;
      END LOOP;
      DELETE FROM cost_allocations WHERE sales_invoice_line_id = v_old_line.id;

      -- Compensating positive stock ledger entry (preserves append-only ledger!)
      IF NOT COALESCE(v_inv.is_direct_dropship, false) THEN
        INSERT INTO stock_movements (organization_id, warehouse_id, product_id, movement_type, quantity, unit_cost_allocated, source_doc_type, source_doc_id, created_by)
        VALUES (
          v_inv.organization_id, v_inv.warehouse_id, v_old_line.product_id, 'ADJUSTMENT_ADD',
          v_old_line.base_quantity,
          CASE WHEN v_old_line.base_quantity > 0 THEN v_old_line.historical_cogs / v_old_line.base_quantity ELSE 0 END,
          'INVOICE_EDIT_REVERSAL', v_inv.id, p_edited_by
        );
      END IF;
    END LOOP;

    -- Reverse old customer balance impact
    IF v_inv.customer_id IS NOT NULL AND v_old_remaining <> 0 THEN
      UPDATE customers SET current_balance = current_balance - v_old_remaining, updated_at = now() WHERE id = v_inv.customer_id;
    END IF;

    -- Reverse old immediate cashbox impact
    IF v_old_paid > 0 THEN
      SELECT id INTO v_cashbox_id FROM cashboxes WHERE branch_id = v_inv.branch_id AND type = 'CASH' AND is_active = true LIMIT 1;
      IF v_cashbox_id IS NOT NULL THEN
        INSERT INTO cash_movements (organization_id, cashbox_id, movement_type, amount, source_doc_type, source_doc_id, notes, created_by)
        VALUES (v_inv.organization_id, v_cashbox_id, 'PAYMENT', v_old_paid, 'INVOICE_EDIT_REVERSAL', v_inv.id, 'عكس تحصيل سابق لتعديل الفاتورة ' || v_inv.invoice_number, p_edited_by);
        UPDATE cashboxes SET current_balance = current_balance - v_old_paid WHERE id = v_cashbox_id;
      END IF;
    END IF;
  END IF;

  -- Replace lines
  DELETE FROM sales_invoice_lines WHERE sales_invoice_id = p_invoice_id;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_lines)
  LOOP
    SELECT id, name_ar INTO v_prod FROM products WHERE id = (v_item->>'product_id')::UUID;
    IF NOT FOUND THEN RAISE EXCEPTION 'أحد الأصناف غير موجود'; END IF;

    v_subtotal := v_subtotal + ((v_item->>'total_line_amount')::NUMERIC(15,2));

    INSERT INTO sales_invoice_lines (
      sales_invoice_id, product_id, product_name_snap, entered_quantity, entered_unit_id,
      conversion_factor, base_quantity, unit_price_snap, line_discount, total_line_amount,
      bars_count, weight_kg, is_scrap, scrap_reason, custom_price_override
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
      (v_item->>'total_line_amount')::NUMERIC(15,2),
      NULLIF(v_item->>'bars_count', '')::INTEGER,
      NULLIF(v_item->>'weight_kg', '')::NUMERIC(15,3),
      COALESCE((v_item->>'is_scrap')::BOOLEAN, false),
      NULLIF(v_item->>'scrap_reason', ''),
      COALESCE((v_item->>'custom_price_override')::BOOLEAN, false)
    );
  END LOOP;

  v_total := GREATEST(0, v_subtotal - COALESCE(p_discount_amount, 0) + COALESCE(p_freight_charge, 0));

  UPDATE sales_invoices
  SET customer_id = p_customer_id,
      sub_customer_id = p_sub_customer_id,
      warehouse_id = p_warehouse_id,
      invoice_date = p_invoice_date,
      payment_type = p_payment_type,
      subtotal = v_subtotal,
      discount_amount = COALESCE(p_discount_amount, 0),
      freight_charge = COALESCE(p_freight_charge, 0),
      total_amount = v_total,
      paid_amount = COALESCE(p_paid_amount, 0),
      notes = p_notes,
      status = CASE WHEN v_old_status IN ('APPROVED', 'COMPLETED') THEN 'DRAFT' ELSE v_old_status END,
      last_edited_by = p_edited_by,
      last_edited_at = now(),
      edit_reason = p_edit_reason,
      updated_at = now()
  WHERE id = p_invoice_id;

  -- Re-approve atomically if it was previously approved
  IF v_old_status IN ('APPROVED', 'COMPLETED') THEN
    PERFORM public.rpc_approve_sales_invoice(p_invoice_id, p_edited_by);
  END IF;

  -- Immutable Audit snapshot before & after
  INSERT INTO audit_logs (organization_id, user_id, action, entity_name, entity_id, old_values, new_values)
  VALUES (
    v_inv.organization_id, p_edited_by, 'EDIT_INVOICE', 'sales_invoices', p_invoice_id,
    jsonb_build_object('header', row_to_json(v_inv), 'lines', COALESCE(v_old_lines, '[]'::jsonb)),
    jsonb_build_object('reason', p_edit_reason, 'new_total', v_total, 'new_paid', p_paid_amount, 'lines', p_lines)
  );

  RETURN jsonb_build_object('success', true, 'invoice_id', p_invoice_id, 'new_total', v_total);
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_edit_sales_invoice(UUID, UUID, TEXT, UUID, UUID, UUID, DATE, payment_type_enum, NUMERIC, NUMERIC, NUMERIC, TEXT, JSONB) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rpc_edit_sales_invoice(UUID, UUID, TEXT, UUID, UUID, UUID, DATE, payment_type_enum, NUMERIC, NUMERIC, NUMERIC, TEXT, JSONB) TO authenticated;

-- 10C. Two-Way Supplier Transaction RPC (Req #1)
CREATE OR REPLACE FUNCTION public.rpc_create_supplier_transaction(
  p_org_id UUID,
  p_supplier_id UUID,
  p_warehouse_id UUID,
  p_cashbox_id UUID,
  p_tx_type VARCHAR,
  p_tx_date DATE,
  p_amount NUMERIC(15,2),
  p_notes TEXT,
  p_lines JSONB,
  p_created_by UUID
) RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_tx_id UUID;
  v_tx_num VARCHAR;
  v_total NUMERIC(15,2) := COALESCE(p_amount, 0);
  v_item JSONB;
  v_prod RECORD;
  v_line_amt NUMERIC(15,2);
BEGIN
  IF auth.uid() IS NULL OR auth.uid() <> p_created_by THEN
    RAISE EXCEPTION 'يجب المصادقة لتنفيذ حركة المورد';
  END IF;

  v_tx_num := get_next_document_number(p_org_id, 'SUPTX', 'SUP');

  IF jsonb_array_length(COALESCE(p_lines, '[]'::jsonb)) > 0 THEN
    v_total := 0;
    FOR v_item IN SELECT * FROM jsonb_array_elements(p_lines) LOOP
      v_total := v_total + ((v_item->>'quantity')::NUMERIC(15,3) * (v_item->>'unit_price')::NUMERIC(15,2));
    END LOOP;
  END IF;

  INSERT INTO supplier_transactions (
    organization_id, supplier_id, warehouse_id, cashbox_id, tx_number, tx_type, tx_date, total_amount, notes, created_by
  ) VALUES (
    p_org_id, p_supplier_id, p_warehouse_id, p_cashbox_id, v_tx_num, p_tx_type, p_tx_date, v_total, p_notes, p_created_by
  ) RETURNING id INTO v_tx_id;

  IF jsonb_array_length(COALESCE(p_lines, '[]'::jsonb)) > 0 THEN
    FOR v_item IN SELECT * FROM jsonb_array_elements(p_lines) LOOP
      SELECT id, name_ar INTO v_prod FROM products WHERE id = (v_item->>'product_id')::UUID;
      v_line_amt := (v_item->>'quantity')::NUMERIC(15,3) * (v_item->>'unit_price')::NUMERIC(15,2);

      INSERT INTO supplier_transaction_lines (
        supplier_transaction_id, product_id, product_name_snap, quantity, unit_id, unit_price, total_line_amount
      ) VALUES (
        v_tx_id, v_prod.id, COALESCE(v_item->>'product_name_snap', v_prod.name_ar),
        (v_item->>'quantity')::NUMERIC(15,3), (v_item->>'unit_id')::UUID, (v_item->>'unit_price')::NUMERIC(15,2), v_line_amt
      );

      IF p_warehouse_id IS NOT NULL AND p_tx_type IN ('SUPPLIER_RETURN', 'SCRAP_BARTER_OUT') THEN
        INSERT INTO stock_movements (
          organization_id, warehouse_id, product_id, movement_type, quantity, unit_cost_allocated, source_doc_type, source_doc_id, created_by
        ) VALUES (
          p_org_id, p_warehouse_id, v_prod.id,
          CASE WHEN p_tx_type = 'SCRAP_BARTER_OUT' THEN 'SCRAP_ISSUE'::movement_type_enum ELSE 'SUPPLIER_RETURN'::movement_type_enum END,
          -(v_item->>'quantity')::NUMERIC(15,3),
          (v_item->>'unit_price')::NUMERIC(15,2),
          'SUPPLIER_TX', v_tx_id, p_created_by
        );
      END IF;
    END LOOP;
  END IF;

  -- Advance Payment deducts from cashbox
  IF p_tx_type = 'ADVANCE_PAYMENT' AND p_cashbox_id IS NOT NULL AND v_total > 0 THEN
    INSERT INTO cash_movements (organization_id, cashbox_id, movement_type, amount, source_doc_type, source_doc_id, notes, created_by)
    VALUES (p_org_id, p_cashbox_id, 'PAYMENT', v_total, 'SUPPLIER_ADVANCE', v_tx_id, COALESCE(p_notes, 'دفعة مقدمة للمورد ' || v_tx_num), p_created_by);
    UPDATE cashboxes SET current_balance = current_balance - v_total WHERE id = p_cashbox_id;
  END IF;

  -- Reduces amount owed to supplier (if negative => supplier owes us credit!)
  UPDATE suppliers
  SET current_balance = current_balance - v_total,
      updated_at = now()
  WHERE id = p_supplier_id;

  INSERT INTO audit_logs (organization_id, user_id, action, entity_name, entity_id, new_values)
  VALUES (p_org_id, p_created_by, 'SUPPLIER_' || p_tx_type, 'supplier_transactions', v_tx_id,
    jsonb_build_object('tx_number', v_tx_num, 'supplier_id', p_supplier_id, 'amount', v_total));

  RETURN jsonb_build_object('success', true, 'id', v_tx_id, 'tx_number', v_tx_num, 'total_amount', v_total);
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_create_supplier_transaction(UUID, UUID, UUID, UUID, VARCHAR, DATE, NUMERIC, TEXT, JSONB, UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rpc_create_supplier_transaction(UUID, UUID, UUID, UUID, VARCHAR, DATE, NUMERIC, TEXT, JSONB, UUID) TO authenticated;

-- ------------------------------------------------------------------------------
-- 11. ENABLE RLS ON ALL NEW & EXISTING OPERATIONAL TABLES
-- ------------------------------------------------------------------------------
ALTER TABLE public.reservations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.reservation_lines ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payment_methods ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.receipt_payment_splits ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.supplier_transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.supplier_transaction_lines ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.quotations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inventory_snapshots ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.expenses ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cash_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.vehicles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.drivers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.purchase_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.purchase_order_lines ENABLE ROW LEVEL SECURITY;

-- Policies for authenticated organization users
DROP POLICY IF EXISTS rls_org_update ON public.organizations;
CREATE POLICY rls_org_update ON public.organizations FOR UPDATE TO authenticated USING (id = auth_org_id()) WITH CHECK (id = auth_org_id());

DROP POLICY IF EXISTS rls_profiles_manage ON public.profiles;
CREATE POLICY rls_profiles_manage ON public.profiles FOR ALL TO authenticated USING (organization_id = auth_org_id()) WITH CHECK (organization_id = auth_org_id());

DROP POLICY IF EXISTS rls_warehouses_all ON public.warehouses;
CREATE POLICY rls_warehouses_all ON public.warehouses FOR ALL TO authenticated USING (organization_id = auth_org_id()) WITH CHECK (organization_id = auth_org_id());

DROP POLICY IF EXISTS rls_reservations_all ON public.reservations;
CREATE POLICY rls_reservations_all ON public.reservations FOR ALL TO authenticated USING (organization_id = auth_org_id()) WITH CHECK (organization_id = auth_org_id());

DROP POLICY IF EXISTS rls_reservation_lines_all ON public.reservation_lines;
CREATE POLICY rls_reservation_lines_all ON public.reservation_lines FOR ALL TO authenticated
  USING (EXISTS (SELECT 1 FROM public.reservations r WHERE r.id = reservation_id AND r.organization_id = auth_org_id()))
  WITH CHECK (EXISTS (SELECT 1 FROM public.reservations r WHERE r.id = reservation_id AND r.organization_id = auth_org_id()));

DROP POLICY IF EXISTS rls_payment_methods_all ON public.payment_methods;
CREATE POLICY rls_payment_methods_all ON public.payment_methods FOR ALL TO authenticated USING (organization_id = auth_org_id()) WITH CHECK (organization_id = auth_org_id());

DROP POLICY IF EXISTS rls_receipts_all ON public.receipts;
CREATE POLICY rls_receipts_all ON public.receipts FOR ALL TO authenticated USING (organization_id = auth_org_id()) WITH CHECK (organization_id = auth_org_id());

DROP POLICY IF EXISTS rls_receipt_splits_all ON public.receipt_payment_splits;
CREATE POLICY rls_receipt_splits_all ON public.receipt_payment_splits FOR ALL TO authenticated
  USING (EXISTS (SELECT 1 FROM public.receipts r WHERE r.id = receipt_id AND r.organization_id = auth_org_id()))
  WITH CHECK (EXISTS (SELECT 1 FROM public.receipts r WHERE r.id = receipt_id AND r.organization_id = auth_org_id()));

DROP POLICY IF EXISTS rls_supplier_tx_all ON public.supplier_transactions;
CREATE POLICY rls_supplier_tx_all ON public.supplier_transactions FOR ALL TO authenticated USING (organization_id = auth_org_id()) WITH CHECK (organization_id = auth_org_id());

DROP POLICY IF EXISTS rls_supplier_tx_lines_all ON public.supplier_transaction_lines;
CREATE POLICY rls_supplier_tx_lines_all ON public.supplier_transaction_lines FOR ALL TO authenticated
  USING (EXISTS (SELECT 1 FROM public.supplier_transactions st WHERE st.id = supplier_transaction_id AND st.organization_id = auth_org_id()))
  WITH CHECK (EXISTS (SELECT 1 FROM public.supplier_transactions st WHERE st.id = supplier_transaction_id AND st.organization_id = auth_org_id()));

DROP POLICY IF EXISTS rls_quotations_all ON public.quotations;
CREATE POLICY rls_quotations_all ON public.quotations FOR ALL TO authenticated USING (organization_id = auth_org_id()) WITH CHECK (organization_id = auth_org_id());

DROP POLICY IF EXISTS rls_inventory_snapshots_all ON public.inventory_snapshots;
CREATE POLICY rls_inventory_snapshots_all ON public.inventory_snapshots FOR ALL TO authenticated USING (organization_id = auth_org_id()) WITH CHECK (organization_id = auth_org_id());

DROP POLICY IF EXISTS rls_expenses_all ON public.expenses;
CREATE POLICY rls_expenses_all ON public.expenses FOR ALL TO authenticated USING (organization_id = auth_org_id()) WITH CHECK (organization_id = auth_org_id());

DROP POLICY IF EXISTS rls_cashboxes_all ON public.cashboxes;
CREATE POLICY rls_cashboxes_all ON public.cashboxes FOR ALL TO authenticated USING (organization_id = auth_org_id()) WITH CHECK (organization_id = auth_org_id());

DROP POLICY IF EXISTS rls_cash_sessions_all ON public.cash_sessions;
CREATE POLICY rls_cash_sessions_all ON public.cash_sessions FOR ALL TO authenticated USING (organization_id = auth_org_id()) WITH CHECK (organization_id = auth_org_id());

DROP POLICY IF EXISTS rls_cash_movements_insert ON public.cash_movements;
DROP POLICY IF EXISTS rls_cash_movements_select ON public.cash_movements;
CREATE POLICY rls_cash_movements_select ON public.cash_movements FOR SELECT TO authenticated USING (organization_id = auth_org_id());
CREATE POLICY rls_cash_movements_insert ON public.cash_movements FOR INSERT TO authenticated WITH CHECK (organization_id = auth_org_id());

DROP POLICY IF EXISTS rls_payments_all ON public.payments;
CREATE POLICY rls_payments_all ON public.payments FOR ALL TO authenticated USING (organization_id = auth_org_id()) WITH CHECK (organization_id = auth_org_id());

DROP POLICY IF EXISTS rls_goods_receipts_all ON public.goods_receipts;
CREATE POLICY rls_goods_receipts_all ON public.goods_receipts FOR ALL TO authenticated USING (organization_id = auth_org_id()) WITH CHECK (organization_id = auth_org_id());

DROP POLICY IF EXISTS rls_goods_receipt_lines_all ON public.goods_receipt_lines;
CREATE POLICY rls_goods_receipt_lines_all ON public.goods_receipt_lines FOR ALL TO authenticated
  USING (EXISTS (SELECT 1 FROM public.goods_receipts g WHERE g.id = goods_receipt_id AND g.organization_id = auth_org_id()))
  WITH CHECK (EXISTS (SELECT 1 FROM public.goods_receipts g WHERE g.id = goods_receipt_id AND g.organization_id = auth_org_id()));

DROP POLICY IF EXISTS rls_sales_invoices_update ON public.sales_invoices;
CREATE POLICY rls_sales_invoices_update ON public.sales_invoices FOR UPDATE TO authenticated USING (organization_id = auth_org_id()) WITH CHECK (organization_id = auth_org_id());

DROP POLICY IF EXISTS rls_sales_invoice_lines_all ON public.sales_invoice_lines;
CREATE POLICY rls_sales_invoice_lines_all ON public.sales_invoice_lines FOR ALL TO authenticated
  USING (EXISTS (SELECT 1 FROM public.sales_invoices s WHERE s.id = sales_invoice_id AND s.organization_id = auth_org_id()))
  WITH CHECK (EXISTS (SELECT 1 FROM public.sales_invoices s WHERE s.id = sales_invoice_id AND s.organization_id = auth_org_id()));

DROP POLICY IF EXISTS rls_audit_logs_org ON public.audit_logs;
CREATE POLICY rls_audit_logs_org ON public.audit_logs FOR SELECT TO authenticated USING (organization_id = auth_org_id());

DROP POLICY IF EXISTS rls_audit_logs_insert ON public.audit_logs;
CREATE POLICY rls_audit_logs_insert ON public.audit_logs FOR INSERT TO authenticated WITH CHECK (organization_id = auth_org_id());

DROP POLICY IF EXISTS rls_vehicles_all ON public.vehicles;
CREATE POLICY rls_vehicles_all ON public.vehicles FOR ALL TO authenticated USING (organization_id = auth_org_id()) WITH CHECK (organization_id = auth_org_id());

DROP POLICY IF EXISTS rls_drivers_all ON public.drivers;
CREATE POLICY rls_drivers_all ON public.drivers FOR ALL TO authenticated USING (organization_id = auth_org_id()) WITH CHECK (organization_id = auth_org_id());

DROP POLICY IF EXISTS rls_delivery_orders_all ON public.delivery_orders;
CREATE POLICY rls_delivery_orders_all ON public.delivery_orders FOR ALL TO authenticated USING (organization_id = auth_org_id()) WITH CHECK (organization_id = auth_org_id());

DROP POLICY IF EXISTS rls_stock_movements_insert ON public.stock_movements;
CREATE POLICY rls_stock_movements_insert ON public.stock_movements FOR INSERT TO authenticated WITH CHECK (organization_id = auth_org_id());

DROP POLICY IF EXISTS rls_price_history_all ON public.product_price_history;
CREATE POLICY rls_price_history_all ON public.product_price_history FOR ALL TO authenticated
  USING (EXISTS (SELECT 1 FROM public.products p WHERE p.id = product_id AND p.organization_id = auth_org_id()))
  WITH CHECK (EXISTS (SELECT 1 FROM public.products p WHERE p.id = product_id AND p.organization_id = auth_org_id()));

-- ------------------------------------------------------------------------------
-- 12. STORAGE BUCKET FOR RECEIPT PROOFS & DOCUMENTS (Req #9)
-- ------------------------------------------------------------------------------
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('erp-documents', 'erp-documents', false, 10485760, ARRAY['image/jpeg', 'image/png', 'image/webp', 'application/pdf'])
ON CONFLICT (id) DO NOTHING;

DROP POLICY IF EXISTS storage_erp_docs_select ON storage.objects;
CREATE POLICY storage_erp_docs_select ON storage.objects FOR SELECT TO authenticated USING (bucket_id = 'erp-documents');

DROP POLICY IF EXISTS storage_erp_docs_insert ON storage.objects;
CREATE POLICY storage_erp_docs_insert ON storage.objects FOR INSERT TO authenticated WITH CHECK (bucket_id = 'erp-documents');

DROP POLICY IF EXISTS storage_erp_docs_update ON storage.objects;
CREATE POLICY storage_erp_docs_update ON storage.objects FOR UPDATE TO authenticated USING (bucket_id = 'erp-documents');
