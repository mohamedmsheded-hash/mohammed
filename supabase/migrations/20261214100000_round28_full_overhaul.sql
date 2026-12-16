-- Round 28 Full Overhaul Migration
-- Covers:
--  - Item 2: Supplier two-way payments & refunds + rpc_cancel_supplier_transaction + rpc_create_payment_voucher
--  - Item 5: Reservations edit & cancel RPCs with atomic cash/credit ledger reconciliation
--  - Item 6 & 7: product_sizes + brands.default_bag_weight_kg + per-line/movement size tracking
--  - Item 9: Delivery role & invoice delivery/loader/carrier assignments + delivery_targets
--  - Item 10: Employee financial accounts (salary, advances, commissions, settlements)
--  - Item 11: Contractors & commission ledger + invoice contractor tracking
--  - Item 14: Stock movements movement_at driven by document date + historical backfill
--  - Item 16: Clean up English seed messages in audit_logs and INV-2026-00007

-- ============================================================================
-- 1. Schema additions (tables & columns)
-- ============================================================================

-- 1a. Brands sack weight & product_sizes (Items 6, 7)
ALTER TABLE public.brands
  ADD COLUMN IF NOT EXISTS default_bag_weight_kg NUMERIC(10,3);

CREATE TABLE IF NOT EXISTS public.product_sizes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  product_id UUID NOT NULL REFERENCES public.products(id) ON DELETE CASCADE,
  size_label VARCHAR(80) NOT NULL,
  diameter_mm NUMERIC(10,2),
  bag_weight_kg NUMERIC(10,3),
  stock_qty NUMERIC(15,3) NOT NULL DEFAULT 0,
  sort_order INTEGER NOT NULL DEFAULT 0,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_product_sizes_unique_label
  ON public.product_sizes (organization_id, product_id, size_label);
CREATE INDEX IF NOT EXISTS idx_product_sizes_product
  ON public.product_sizes (product_id, is_active, sort_order);

-- Add size tracking columns on document lines & stock_movements
ALTER TABLE public.sales_invoice_lines
  ADD COLUMN IF NOT EXISTS product_size_id UUID REFERENCES public.product_sizes(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS size_label_snap VARCHAR(80),
  ADD COLUMN IF NOT EXISTS line_notes TEXT;

ALTER TABLE public.reservation_lines
  ADD COLUMN IF NOT EXISTS product_size_id UUID REFERENCES public.product_sizes(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS size_label_snap VARCHAR(80),
  ADD COLUMN IF NOT EXISTS line_notes TEXT;

ALTER TABLE public.goods_receipt_lines
  ADD COLUMN IF NOT EXISTS product_size_id UUID REFERENCES public.product_sizes(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS size_label_snap VARCHAR(80);

ALTER TABLE public.stock_movements
  ADD COLUMN IF NOT EXISTS product_size_id UUID REFERENCES public.product_sizes(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS size_label_snap VARCHAR(80);

-- 1b. Supplier transactions cancellation metadata + two-way payments (Item 2)
ALTER TABLE public.supplier_transactions
  ADD COLUMN IF NOT EXISTS status VARCHAR(30) NOT NULL DEFAULT 'APPROVED',
  ADD COLUMN IF NOT EXISTS cancelled_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS cancelled_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS cancellation_reason TEXT;

ALTER TABLE public.payments
  ADD COLUMN IF NOT EXISTS direction VARCHAR(20) NOT NULL DEFAULT 'PAYMENT';

-- 1c. Contractors & Commissions (Item 11)
CREATE TABLE IF NOT EXISTS public.contractors (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  code VARCHAR(40) NOT NULL,
  name_ar VARCHAR(200) NOT NULL,
  phone VARCHAR(40),
  national_id VARCHAR(40),
  address TEXT,
  commission_type VARCHAR(20) NOT NULL DEFAULT 'FIXED' CHECK (commission_type IN ('FIXED', 'PERCENT')),
  commission_value NUMERIC(15,2) NOT NULL DEFAULT 0 CHECK (commission_value >= 0),
  current_balance NUMERIC(15,2) NOT NULL DEFAULT 0,
  notes TEXT,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_contractors_org_code
  ON public.contractors (organization_id, code);

CREATE TABLE IF NOT EXISTS public.contractor_ledger_entries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  contractor_id UUID NOT NULL REFERENCES public.contractors(id) ON DELETE CASCADE,
  sales_invoice_id UUID REFERENCES public.sales_invoices(id) ON DELETE SET NULL,
  entry_date DATE NOT NULL DEFAULT CURRENT_DATE,
  entry_type VARCHAR(30) NOT NULL CHECK (entry_type IN ('COMMISSION', 'ADJUSTMENT', 'SETTLEMENT')),
  amount NUMERIC(15,2) NOT NULL CHECK (amount > 0),
  signed_amount NUMERIC(15,2) NOT NULL,
  cashbox_id UUID REFERENCES public.cashboxes(id) ON DELETE SET NULL,
  notes TEXT,
  created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_contractor_ledger_contractor
  ON public.contractor_ledger_entries (contractor_id, entry_date DESC);

-- 1d. Delivery & Employee Accounts (Items 9, 10)
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS job_title VARCHAR(120),
  ADD COLUMN IF NOT EXISTS base_salary NUMERIC(15,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS commission_rate NUMERIC(10,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS current_balance NUMERIC(15,2) NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS public.employee_ledger_entries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  employee_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  entry_date DATE NOT NULL DEFAULT CURRENT_DATE,
  entry_type VARCHAR(30) NOT NULL CHECK (entry_type IN ('SALARY', 'ADVANCE', 'COMMISSION', 'DEDUCTION', 'SETTLEMENT')),
  amount NUMERIC(15,2) NOT NULL CHECK (amount > 0),
  signed_amount NUMERIC(15,2) NOT NULL,
  cashbox_id UUID REFERENCES public.cashboxes(id) ON DELETE SET NULL,
  reference_doc_type VARCHAR(60),
  reference_doc_id UUID,
  notes TEXT,
  created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_employee_ledger_employee
  ON public.employee_ledger_entries (employee_id, entry_date DESC);

CREATE TABLE IF NOT EXISTS public.delivery_targets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  employee_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  period_month VARCHAR(7) NOT NULL,
  target_quantity NUMERIC(15,3) NOT NULL DEFAULT 0 CHECK (target_quantity >= 0),
  unit_label VARCHAR(40) NOT NULL DEFAULT 'طن / وحدة',
  commission_per_unit NUMERIC(15,2) NOT NULL DEFAULT 0 CHECK (commission_per_unit >= 0),
  bonus_amount NUMERIC(15,2) NOT NULL DEFAULT 0 CHECK (bonus_amount >= 0),
  status VARCHAR(20) NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'SETTLED')),
  settled_amount NUMERIC(15,2) NOT NULL DEFAULT 0,
  settled_at TIMESTAMPTZ,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_delivery_targets_emp_month
  ON public.delivery_targets (organization_id, employee_id, period_month);

-- Sales invoice delivery staff + contractor columns (Items 9, 11)
ALTER TABLE public.sales_invoices
  ADD COLUMN IF NOT EXISTS delivered_by_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS delivered_by_name_snap VARCHAR(200),
  ADD COLUMN IF NOT EXISTS loaded_by_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS loaded_by_name_snap VARCHAR(200),
  ADD COLUMN IF NOT EXISTS carried_by_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS carried_by_name_snap VARCHAR(200),
  ADD COLUMN IF NOT EXISTS contractor_id UUID REFERENCES public.contractors(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS contractor_name_snap VARCHAR(200),
  ADD COLUMN IF NOT EXISTS contractor_commission_amount NUMERIC(15,2) NOT NULL DEFAULT 0;

-- ============================================================================
-- 2. RLS & Role Policies for New Tables
-- ============================================================================
ALTER TABLE public.product_sizes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.contractors ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.contractor_ledger_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.employee_ledger_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.delivery_targets ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS rls_product_sizes_org ON public.product_sizes;
CREATE POLICY rls_product_sizes_org ON public.product_sizes
  FOR ALL TO authenticated
  USING (organization_id = public.auth_org_id())
  WITH CHECK (organization_id = public.auth_org_id());

DROP POLICY IF EXISTS rls_contractors_org ON public.contractors;
CREATE POLICY rls_contractors_org ON public.contractors
  FOR ALL TO authenticated
  USING (organization_id = public.auth_org_id())
  WITH CHECK (organization_id = public.auth_org_id());

DROP POLICY IF EXISTS rls_contractor_ledger_org ON public.contractor_ledger_entries;
CREATE POLICY rls_contractor_ledger_org ON public.contractor_ledger_entries
  FOR ALL TO authenticated
  USING (organization_id = public.auth_org_id())
  WITH CHECK (organization_id = public.auth_org_id());

DROP POLICY IF EXISTS rls_employee_ledger_org ON public.employee_ledger_entries;
CREATE POLICY rls_employee_ledger_org ON public.employee_ledger_entries
  FOR ALL TO authenticated
  USING (organization_id = public.auth_org_id())
  WITH CHECK (organization_id = public.auth_org_id());

DROP POLICY IF EXISTS rls_delivery_targets_org ON public.delivery_targets;
CREATE POLICY rls_delivery_targets_org ON public.delivery_targets
  FOR ALL TO authenticated
  USING (organization_id = public.auth_org_id())
  WITH CHECK (organization_id = public.auth_org_id());

-- Ensure DELIVERY role exists for every organization
INSERT INTO public.roles (organization_id, code, name_ar, description, is_system, permissions_json)
SELECT o.id, 'DELIVERY', 'مندوب توصيل وسائق', 'صلاحيات توصيل الطلبات ومتابعة الأهداف', true,
  '{"page_dashboard_view":true,"page_delivery_view":true,"page_sales_view":true,"page_attendance_view":true,"attendance_register":true}'::jsonb
FROM public.organizations o
WHERE NOT EXISTS (
  SELECT 1 FROM public.roles r WHERE r.organization_id = o.id AND r.code = 'DELIVERY'
);

-- ============================================================================
-- 3. Update Immutability Triggers so rpc_edit_sales_invoice_core works cleanly
-- ============================================================================
CREATE OR REPLACE FUNCTION public.prevent_sales_invoice_fact_update()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF current_setting('app.invoice_edit', true) = 'on' THEN
    RETURN NEW;
  END IF;

  IF OLD.status = 'DRAFT' AND NEW.status IN ('DRAFT', 'APPROVED', 'CANCELLED') THEN
    RETURN NEW;
  END IF;

  IF (to_jsonb(NEW) - ARRAY[
        'status', 'paid_amount', 'remaining_balance', 'approved_by', 'approved_at', 'updated_at',
        'last_edited_by', 'last_edited_at', 'edit_reason', 'cancel_reason', 'cancellation_reason',
        'cancelled_by', 'cancelled_at'
      ]::TEXT[])
     IS DISTINCT FROM
     (to_jsonb(OLD) - ARRAY[
        'status', 'paid_amount', 'remaining_balance', 'approved_by', 'approved_at', 'updated_at',
        'last_edited_by', 'last_edited_at', 'edit_reason', 'cancel_reason', 'cancellation_reason',
        'cancelled_by', 'cancelled_at'
      ]::TEXT[]) THEN
    RAISE EXCEPTION 'Invoice facts are immutable; cancel the invoice and create a replacement instead'
      USING ERRCODE = '55000';
  END IF;

  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.prevent_sales_invoice_line_fact_update()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF current_setting('app.invoice_edit', true) = 'on' THEN
    RETURN NEW;
  END IF;

  IF (to_jsonb(NEW) - ARRAY['historical_cogs', 'historical_profit', 'is_superseded', 'product_size_id', 'size_label_snap']::TEXT[])
     IS DISTINCT FROM
     (to_jsonb(OLD) - ARRAY['historical_cogs', 'historical_profit', 'is_superseded', 'product_size_id', 'size_label_snap']::TEXT[]) THEN
    RAISE EXCEPTION 'Invoice line facts are immutable; cancel the invoice and create a replacement instead'
      USING ERRCODE = '55000';
  END IF;

  RETURN NEW;
END;
$function$;

-- ============================================================================
-- 4. One-Time Cleanup & Data Backfill (Items 6, 7, 14, 16)
-- ============================================================================

-- Item 16: Clean audit_logs English seed strings & INV-2026-00007 cancellation_reason
ALTER TABLE public.audit_logs DISABLE TRIGGER prevent_financial_hard_delete;
ALTER TABLE public.audit_logs DISABLE TRIGGER prevent_financial_ledger_update;

DELETE FROM public.audit_logs
WHERE id IN (
  'd192ed26-b612-4eef-8aaa-726b2fe77e49',
  '4c62c9d0-1d3a-4588-8d2b-052ae85dd6ba',
  'af0128a0-390c-446a-9619-050d4f7f3993'
);

ALTER TABLE public.audit_logs ENABLE TRIGGER prevent_financial_hard_delete;
ALTER TABLE public.audit_logs ENABLE TRIGGER prevent_financial_ledger_update;

UPDATE public.sales_invoices
SET cancellation_reason = 'تم إلغاء المسودة لعدم استكمال العميل للطلب'
WHERE id = '2e799e02-1c7d-48de-af0d-46c462775991'
  AND cancellation_reason LIKE '%خطأ تهيئة%';

UPDATE public.receipts
SET notes = 'دفعة نقدية من شركة العربي | تم رفض الإيصال لتكرار الإدخال'
WHERE id = 'b8ddd256-eca2-4b2b-b4ee-501c5101bd10'
  AND notes LIKE '%خطأ تهيئة%';

-- Item 6 & 7: Brand links, brand default_bag_weight_kg, and steel product_sizes
UPDATE public.brands SET default_bag_weight_kg = 50 WHERE name_ar IN ('أسمنت السويس', 'أسمنت السويدي', 'أسمنت رمادي');

UPDATE public.products p
SET brand_id = COALESCE(p.brand_id, (
  SELECT b.id FROM public.brands b
  WHERE b.organization_id = p.organization_id
    AND (
      (p.name_ar LIKE '%عز%' AND b.name_ar LIKE '%عز%') OR
      (p.name_ar LIKE '%بشاي%' AND b.name_ar LIKE '%بشاي%') OR
      (p.name_ar LIKE '%السويدي%' AND b.name_ar LIKE '%السويدي%') OR
      (p.name_ar LIKE '%السويس%' AND b.name_ar LIKE '%السويس%') OR
      (p.name_ar LIKE '%رمل%' AND b.name_ar LIKE '%رمل%') OR
      (p.name_ar LIKE '%زلط%' AND b.name_ar LIKE '%زلط%') OR
      (p.name_ar LIKE '%طوب%' AND b.name_ar LIKE '%العمار%')
    )
  LIMIT 1
));

-- Clean existing steel names into parent item names and create sizes
UPDATE public.products
SET name_ar = 'حديد عز تسليح مشرشر'
WHERE id = '9ba6eb6d-83fa-4138-9a71-491f367e212a';

UPDATE public.products
SET name_ar = 'حديد بشاي تسليح مشرشر'
WHERE id = '3a35b92d-8972-4e7a-aad4-8e6271ad037a';

-- Seed sizes for حديد عز
INSERT INTO public.product_sizes (organization_id, product_id, size_label, diameter_mm, stock_qty, sort_order)
SELECT '4e4f596a-50ba-4fe8-a804-523335d7a056', '9ba6eb6d-83fa-4138-9a71-491f367e212a', v.lbl, v.mm,
  CASE WHEN v.mm = 12 THEN COALESCE((SELECT SUM(balance) FROM public.stock_balances WHERE product_id = '9ba6eb6d-83fa-4138-9a71-491f367e212a'), 0) ELSE 0 END,
  v.ord
FROM (VALUES ('6 مم', 6, 1), ('8 مم', 8, 2), ('10 مم', 10, 3), ('12 مم', 12, 4), ('14 مم', 14, 5), ('16 مم', 16, 6), ('18 مم', 18, 7), ('22 مم', 22, 8), ('25 مم', 25, 9)) AS v(lbl, mm, ord)
WHERE EXISTS (SELECT 1 FROM public.products WHERE id = '9ba6eb6d-83fa-4138-9a71-491f367e212a')
ON CONFLICT (organization_id, product_id, size_label) DO NOTHING;

-- Seed sizes for حديد بشاي
INSERT INTO public.product_sizes (organization_id, product_id, size_label, diameter_mm, stock_qty, sort_order)
SELECT '4e4f596a-50ba-4fe8-a804-523335d7a056', '3a35b92d-8972-4e7a-aad4-8e6271ad037a', v.lbl, v.mm,
  CASE WHEN v.mm = 16 THEN COALESCE((SELECT SUM(balance) FROM public.stock_balances WHERE product_id = '3a35b92d-8972-4e7a-aad4-8e6271ad037a'), 0) ELSE 0 END,
  v.ord
FROM (VALUES ('10 مم', 10, 1), ('12 مم', 12, 2), ('16 مم', 16, 3), ('18 مم', 18, 4), ('20 مم', 20, 5)) AS v(lbl, mm, ord)
WHERE EXISTS (SELECT 1 FROM public.products WHERE id = '3a35b92d-8972-4e7a-aad4-8e6271ad037a')
ON CONFLICT (organization_id, product_id, size_label) DO NOTHING;

-- Backfill size links on historical lines & movements for existing steel products
ALTER TABLE public.sales_invoice_lines DISABLE TRIGGER sales_invoice_line_facts_immutable;
ALTER TABLE public.stock_movements DISABLE TRIGGER prevent_financial_ledger_update;

UPDATE public.sales_invoice_lines sil
SET product_size_id = ps.id,
    size_label_snap = ps.size_label
FROM public.product_sizes ps
WHERE sil.product_size_id IS NULL
  AND ((sil.product_id = '9ba6eb6d-83fa-4138-9a71-491f367e212a' AND ps.product_id = sil.product_id AND ps.size_label = '12 مم')
    OR (sil.product_id = '3a35b92d-8972-4e7a-aad4-8e6271ad037a' AND ps.product_id = sil.product_id AND ps.size_label = '16 مم'));

UPDATE public.reservation_lines rl
SET product_size_id = ps.id,
    size_label_snap = ps.size_label
FROM public.product_sizes ps
WHERE rl.product_size_id IS NULL
  AND ((rl.product_id = '9ba6eb6d-83fa-4138-9a71-491f367e212a' AND ps.product_id = rl.product_id AND ps.size_label = '12 مم')
    OR (rl.product_id = '3a35b92d-8972-4e7a-aad4-8e6271ad037a' AND ps.product_id = rl.product_id AND ps.size_label = '16 مم'));

UPDATE public.goods_receipt_lines grl
SET product_size_id = ps.id,
    size_label_snap = ps.size_label
FROM public.product_sizes ps
WHERE grl.product_size_id IS NULL
  AND ((grl.product_id = '9ba6eb6d-83fa-4138-9a71-491f367e212a' AND ps.product_id = grl.product_id AND ps.size_label = '12 مم')
    OR (grl.product_id = '3a35b92d-8972-4e7a-aad4-8e6271ad037a' AND ps.product_id = grl.product_id AND ps.size_label = '16 مم'));

UPDATE public.stock_movements sm
SET product_size_id = ps.id,
    size_label_snap = ps.size_label
FROM public.product_sizes ps
WHERE sm.product_size_id IS NULL
  AND ((sm.product_id = '9ba6eb6d-83fa-4138-9a71-491f367e212a' AND ps.product_id = sm.product_id AND ps.size_label = '12 مم')
    OR (sm.product_id = '3a35b92d-8972-4e7a-aad4-8e6271ad037a' AND ps.product_id = sm.product_id AND ps.size_label = '16 مم'));

-- Item 14: Backfill stock_movements.movement_at using actual document dates
UPDATE public.stock_movements sm
SET movement_at = (si.invoice_date::timestamp + time '12:00:00') AT TIME ZONE 'Africa/Cairo'
FROM public.sales_invoices si
WHERE sm.source_doc_type IN ('SALES_INVOICE', 'INVOICE_EDIT_REVERSAL')
  AND sm.source_doc_id = si.id;

UPDATE public.stock_movements sm
SET movement_at = (gr.receipt_date::timestamp + time '12:00:00') AT TIME ZONE 'Africa/Cairo'
FROM public.goods_receipts gr
WHERE sm.source_doc_type IN ('GOODS_RECEIPT', 'GOODS_RECEIPT_REVERSAL')
  AND sm.source_doc_id = gr.id;

UPDATE public.stock_movements sm
SET movement_at = (sr.return_date::timestamp + time '12:00:00') AT TIME ZONE 'Africa/Cairo'
FROM public.sales_returns sr
WHERE sm.source_doc_type IN ('SALES_RETURN', 'SALES_RETURN_VOID', 'SALES_RETURN_CORRECTION')
  AND sm.source_doc_id = sr.id;

UPDATE public.stock_movements sm
SET movement_at = (st.tx_date::timestamp + time '12:00:00') AT TIME ZONE 'Africa/Cairo'
FROM public.supplier_transactions st
WHERE sm.source_doc_type = 'SUPPLIER_TX'
  AND sm.source_doc_id = st.id;

ALTER TABLE public.sales_invoice_lines ENABLE TRIGGER sales_invoice_line_facts_immutable;
ALTER TABLE public.stock_movements ENABLE TRIGGER prevent_financial_ledger_update;

-- ============================================================================
-- 5. Updated & New Atomic RPCs
-- ============================================================================

-- 5a. rpc_approve_sales_invoice (Item 14 movement_at + Item 6 size stock + Item 11 contractor commission)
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
  v_all_fulfilled BOOLEAN;
  v_doc_at TIMESTAMPTZ;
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

  -- Post contractor commission ledger entry if linked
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
      SELECT cashbox_id INTO v_default_cashbox_id FROM public.payment_methods WHERE id = v_inv.payment_method_id;
    END IF;
    IF v_default_cashbox_id IS NULL THEN
      SELECT id INTO v_default_cashbox_id FROM public.cashboxes WHERE branch_id = v_inv.branch_id AND type = 'CASH' AND is_active = true LIMIT 1;
    END IF;
    IF v_default_cashbox_id IS NOT NULL THEN
      INSERT INTO public.cash_movements (organization_id, cashbox_id, movement_type, amount, source_doc_type, source_doc_id, notes, created_by)
      VALUES (v_inv.organization_id, v_default_cashbox_id, 'RECEIPT', v_inv.paid_amount, 'SALES_INVOICE', v_inv.id, 'تحصيل فوري لفاتورة ' || v_inv.invoice_number, p_approved_by);

      UPDATE public.cashboxes SET current_balance = current_balance + v_inv.paid_amount WHERE id = v_default_cashbox_id;
    END IF;
  END IF;

  UPDATE public.sales_invoices
  SET status = 'APPROVED', approved_by = p_approved_by, approved_at = now(), updated_at = now()
  WHERE id = p_invoice_id;

  INSERT INTO public.audit_logs (organization_id, user_id, action, entity_name, entity_id, new_values)
  VALUES (v_inv.organization_id, p_approved_by, 'APPROVE', 'sales_invoices', v_inv.id,
    jsonb_build_object('invoice_number', v_inv.invoice_number, 'total_amount', v_inv.total_amount, 'historical_cogs', v_total_cogs));

  RETURN jsonb_build_object('success', true, 'invoice_id', v_inv.id, 'invoice_number', v_inv.invoice_number, 'status', 'APPROVED', 'historical_cogs', v_total_cogs);
END;
$function$;

-- 5b. rpc_receive_goods_with_layers_core (Item 14 movement_at + Item 6 size stock)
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

  RETURN jsonb_build_object('success', true, 'receipt_id', v_rcpt.id, 'receipt_number', v_rcpt.receipt_number);
END;
$function$;

-- 5c. rpc_cancel_goods_receipt (Item 14 movement_at + Item 6 size stock)
CREATE OR REPLACE FUNCTION public.rpc_cancel_goods_receipt(p_receipt_id uuid, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_profile RECORD;
  v_receipt RECORD;
  v_line RECORD;
  v_current NUMERIC(15,3);
  v_total NUMERIC(15,2);
  v_movement_ids UUID[] := '{}';
  v_movement_id UUID;
  v_doc_at TIMESTAMPTZ;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'يجب تسجيل الدخول أولًا'; END IF;
  IF trim(COALESCE(p_reason, '')) = '' THEN RAISE EXCEPTION 'سبب إلغاء إذن الاستلام مطلوب'; END IF;

  SELECT * INTO v_profile FROM public.profiles WHERE id = auth.uid() AND is_active = true;
  IF v_profile.id IS NULL THEN RAISE EXCEPTION 'حساب الموظف غير موجود أو غير نشط'; END IF;
  IF NOT public.user_has_permission('purchases_create') THEN RAISE EXCEPTION 'ليس لديك صلاحية إلغاء أذون الاستلام'; END IF;

  SELECT * INTO v_receipt FROM public.goods_receipts WHERE id = p_receipt_id FOR UPDATE;
  IF v_receipt.id IS NULL THEN RAISE EXCEPTION 'إذن الاستلام غير موجود'; END IF;
  IF v_receipt.organization_id <> v_profile.organization_id THEN RAISE EXCEPTION 'لا يمكن إلغاء إذن استلام لمؤسسة أخرى'; END IF;
  IF v_receipt.status = 'CANCELLED' THEN RAISE EXCEPTION 'تم إلغاء إذن الاستلام مسبقًا'; END IF;

  v_doc_at := (v_receipt.receipt_date::timestamp + time '12:00:00') AT TIME ZONE 'Africa/Cairo';

  FOR v_line IN SELECT * FROM public.goods_receipt_lines WHERE goods_receipt_id = p_receipt_id FOR UPDATE
  LOOP
    SELECT COALESCE(SUM(quantity), 0) INTO v_current
    FROM public.stock_movements
    WHERE organization_id = v_receipt.organization_id
      AND warehouse_id = v_receipt.warehouse_id
      AND product_id = v_line.product_id;

    IF v_current < v_line.base_unit_qty THEN
      RAISE EXCEPTION 'لا يمكن إلغاء إذن الاستلام: رصيد الصنف % أقل من كمية الاستلام % بوحدة الأساس', round(v_current,3), round(v_line.base_unit_qty,3);
    END IF;
  END LOOP;

  SELECT COALESCE(SUM(total_line_cost), 0) INTO v_total FROM public.goods_receipt_lines WHERE goods_receipt_id = p_receipt_id;

  UPDATE public.goods_receipts
  SET status = 'CANCELLED', cancelled_at = now(), cancelled_by = auth.uid(), cancellation_reason = btrim(p_reason)
  WHERE id = p_receipt_id;

  FOR v_line IN SELECT * FROM public.goods_receipt_lines WHERE goods_receipt_id = p_receipt_id
  LOOP
    INSERT INTO public.stock_movements (
      organization_id, warehouse_id, product_id, product_size_id, size_label_snap, movement_type, quantity,
      unit_cost_allocated, source_doc_type, source_doc_id, movement_at, created_by
    ) VALUES (
      v_receipt.organization_id, v_receipt.warehouse_id, v_line.product_id,
      v_line.product_size_id, v_line.size_label_snap,
      'ADJUSTMENT_SUB', -v_line.base_unit_qty,
      COALESCE(v_line.purchase_unit_price, 0), 'GOODS_RECEIPT_REVERSAL', p_receipt_id, v_doc_at, auth.uid()
    ) RETURNING id INTO v_movement_id;

    IF v_line.product_size_id IS NOT NULL THEN
      UPDATE public.product_sizes
      SET stock_qty = stock_qty - v_line.base_unit_qty, updated_at = now()
      WHERE id = v_line.product_size_id;
    END IF;

    v_movement_ids := array_append(v_movement_ids, v_movement_id);
  END LOOP;

  IF v_receipt.supplier_id IS NOT NULL THEN
    UPDATE public.suppliers
    SET current_balance = current_balance - v_total, updated_at = now()
    WHERE id = v_receipt.supplier_id AND organization_id = v_receipt.organization_id;
  END IF;

  INSERT INTO public.audit_logs (organization_id, user_id, action, entity_name, entity_id, old_values, new_values)
  VALUES (
    v_receipt.organization_id, auth.uid(), 'CANCEL_GOODS_RECEIPT', 'goods_receipts', v_receipt.id,
    jsonb_build_object('status', 'RECEIVED', 'receipt_number', v_receipt.receipt_number),
    jsonb_build_object('status', 'CANCELLED', 'reason', btrim(p_reason), 'supplier_balance_reversal', v_total, 'stock_movement_ids', v_movement_ids)
  );

  RETURN jsonb_build_object('success', true, 'receiptId', p_receipt_id, 'supplierBalanceReversal', v_total, 'stockMovementIds', v_movement_ids);
END;
$function$;

-- 5d. rpc_process_sales_return_core (Item 14 movement_at + Item 6 size stock)
CREATE OR REPLACE FUNCTION public.rpc_process_sales_return_core(p_original_invoice_id uuid, p_return_date date, p_reason text, p_refund_method character varying, p_cashbox_id uuid, p_approved_by uuid, p_lines jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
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
  v_doc_at TIMESTAMPTZ;
  v_base_returned NUMERIC(15,3);
BEGIN
  SELECT * INTO v_inv FROM public.sales_invoices WHERE id = p_original_invoice_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'فاتورة المبيعات الأصلية غير موجودة برقم: %', p_original_invoice_id; END IF;
  IF v_inv.status != 'APPROVED' THEN RAISE EXCEPTION 'لا يمكن عمل مرتجع إلا على فاتورة مبيعات معتمدة (الحالة الحالية: %)', v_inv.status; END IF;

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
    IF p_cashbox_id IS NULL THEN RAISE EXCEPTION 'يجب تحديد الخزينة لصرف المرتجع النقدي'; END IF;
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
$function$;

-- 5e. rpc_edit_sales_invoice_core (preserves movement_at + size + line_notes)
CREATE OR REPLACE FUNCTION public.rpc_edit_sales_invoice_core(p_invoice_id uuid, p_edited_by uuid, p_edit_reason text, p_customer_id uuid, p_sub_customer_id uuid, p_warehouse_id uuid, p_invoice_date date, p_payment_type payment_type_enum, p_discount_amount numeric, p_freight_charge numeric, p_paid_amount numeric, p_notes text, p_lines jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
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
  v_old_doc_at TIMESTAMPTZ;
BEGIN
  IF auth.uid() IS NULL OR auth.uid() <> p_edited_by THEN
    RAISE EXCEPTION 'يجب المصادقة باسم الموظف الحالي لتعديل الفاتورة';
  END IF;

  SELECT * INTO v_inv FROM public.sales_invoices WHERE id = p_invoice_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'الفاتورة غير موجودة'; END IF;

  v_old_doc_at := (v_inv.invoice_date::timestamp + time '12:00:00') AT TIME ZONE 'Africa/Cairo';

  SELECT jsonb_agg(row_to_json(line)) INTO v_old_lines
  FROM public.sales_invoice_lines AS line
  WHERE line.sales_invoice_id = p_invoice_id;
  v_old_status := v_inv.status;
  v_old_remaining := v_inv.remaining_balance;
  v_old_paid := v_inv.paid_amount;

  SELECT settings INTO v_settings FROM public.organizations WHERE id = v_inv.organization_id;
  SELECT COALESCE(
    (SELECT (rate_entry->>'rate')::NUMERIC(5,2)
     FROM jsonb_array_elements(COALESCE(v_settings->'vat_rates', '[]'::JSONB)) AS rate_entry
     WHERE (rate_entry->>'effective_from')::DATE <= p_invoice_date
     ORDER BY (rate_entry->>'effective_from')::DATE DESC LIMIT 1),
    COALESCE(NULLIF(v_settings->>'vat_rate', '')::NUMERIC(5,2), 14.00)
  ) INTO v_company_rate;

  IF v_old_status IN ('APPROVED', 'COMPLETED') THEN
    FOR v_old_line IN SELECT * FROM public.sales_invoice_lines WHERE sales_invoice_id = p_invoice_id
    LOOP
      FOR v_alloc IN SELECT * FROM public.cost_allocations WHERE sales_invoice_line_id = v_old_line.id
      LOOP
        UPDATE public.inventory_cost_layers
        SET remaining_qty = remaining_qty + v_alloc.quantity_consumed, is_exhausted = false
        WHERE id = v_alloc.cost_layer_id;
      END LOOP;
      DELETE FROM public.cost_allocations WHERE sales_invoice_line_id = v_old_line.id;

      IF NOT COALESCE(v_inv.is_direct_dropship, false) THEN
        INSERT INTO public.stock_movements (
          organization_id, warehouse_id, product_id, product_size_id, size_label_snap, movement_type, quantity,
          unit_cost_allocated, source_doc_type, source_doc_id, movement_at, created_by
        ) VALUES (
          v_inv.organization_id, v_inv.warehouse_id, v_old_line.product_id,
          v_old_line.product_size_id, v_old_line.size_label_snap, 'ADJUSTMENT_ADD', v_old_line.base_quantity,
          CASE WHEN v_old_line.base_quantity > 0 THEN v_old_line.historical_cogs / v_old_line.base_quantity ELSE 0 END,
          'INVOICE_EDIT_REVERSAL', v_inv.id, v_old_doc_at, p_edited_by
        );
        IF v_old_line.product_size_id IS NOT NULL THEN
          UPDATE public.product_sizes SET stock_qty = stock_qty + v_old_line.base_quantity, updated_at = now() WHERE id = v_old_line.product_size_id;
        END IF;
      END IF;
    END LOOP;

    IF v_inv.customer_id IS NOT NULL AND v_old_remaining <> 0 THEN
      UPDATE public.customers SET current_balance = current_balance - v_old_remaining, updated_at = now() WHERE id = v_inv.customer_id;
    END IF;

    IF v_inv.contractor_id IS NOT NULL AND COALESCE(v_inv.contractor_commission_amount, 0) > 0 THEN
      INSERT INTO public.contractor_ledger_entries (
        organization_id, contractor_id, sales_invoice_id, entry_date, entry_type,
        amount, signed_amount, notes, created_by
      ) VALUES (
        v_inv.organization_id, v_inv.contractor_id, v_inv.id, v_inv.invoice_date, 'ADJUSTMENT',
        v_inv.contractor_commission_amount, -v_inv.contractor_commission_amount,
        'عكس عمولة مقاول لتعديل فاتورة رقم ' || v_inv.invoice_number, p_edited_by
      );
      UPDATE public.contractors
      SET current_balance = current_balance - v_inv.contractor_commission_amount,
          updated_at = now()
      WHERE id = v_inv.contractor_id;
    END IF;

    IF v_old_paid > 0 THEN
      SELECT id INTO v_cashbox_id FROM public.cashboxes WHERE branch_id = v_inv.branch_id AND type = 'CASH' AND is_active = true LIMIT 1;
      IF v_cashbox_id IS NOT NULL THEN
        INSERT INTO public.cash_movements (organization_id, cashbox_id, movement_type, amount, source_doc_type, source_doc_id, notes, created_by)
        VALUES (v_inv.organization_id, v_cashbox_id, 'PAYMENT', v_old_paid, 'INVOICE_EDIT_REVERSAL', v_inv.id, 'عكس تحصيل سابق لتعديل الفاتورة ' || v_inv.invoice_number, p_edited_by);
        UPDATE public.cashboxes SET current_balance = current_balance - v_old_paid WHERE id = v_cashbox_id;
      END IF;
    END IF;
  END IF;

  SELECT COALESCE(SUM((line_item->>'total_line_amount')::NUMERIC(15,2)), 0) INTO v_subtotal FROM jsonb_array_elements(p_lines) AS line_item;
  v_global_discount := LEAST(GREATEST(COALESCE(p_discount_amount, 0), 0), GREATEST(v_subtotal, 0));
  v_tax_amount := 0;

  PERFORM set_config('app.invoice_edit', 'on', true);
  DELETE FROM public.sales_invoice_lines WHERE sales_invoice_id = p_invoice_id;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_lines)
  LOOP
    SELECT id, name_ar, COALESCE(vat_exempt, false) AS vat_exempt, vat_rate_override INTO v_prod
    FROM public.products WHERE id = (v_item->>'product_id')::UUID;
    IF NOT FOUND THEN RAISE EXCEPTION 'أحد الأصناف غير موجود'; END IF;

    v_line_total := (v_item->>'total_line_amount')::NUMERIC(15,2);
    v_discount_share := CASE WHEN v_subtotal > 0 THEN v_global_discount * GREATEST(v_line_total, 0) / v_subtotal ELSE 0 END;
    v_line_rate := CASE WHEN v_prod.vat_exempt THEN 0 ELSE COALESCE(v_prod.vat_rate_override, v_company_rate) END;
    v_line_vat := ROUND(GREATEST(0, v_line_total - v_discount_share) * v_line_rate / 100, 2);
    v_tax_amount := v_tax_amount + v_line_vat;

    INSERT INTO public.sales_invoice_lines (
      sales_invoice_id, product_id, product_size_id, size_label_snap, product_name_snap, entered_quantity, entered_unit_id,
      conversion_factor, base_quantity, unit_price_snap, line_discount, total_line_amount,
      bars_count, weight_kg, is_scrap, scrap_reason, line_notes, custom_price_override, vat_rate_snap, vat_amount
    ) VALUES (
      p_invoice_id, v_prod.id,
      NULLIF(v_item->>'product_size_id', '')::UUID, NULLIF(v_item->>'size_label_snap', ''),
      COALESCE(v_item->>'product_name_snap', v_prod.name_ar),
      (v_item->>'entered_quantity')::NUMERIC(15,3), (v_item->>'entered_unit_id')::UUID,
      COALESCE((v_item->>'conversion_factor')::NUMERIC(18,6), 1.0),
      COALESCE((v_item->>'base_quantity')::NUMERIC(15,3), (v_item->>'entered_quantity')::NUMERIC(15,3)),
      (v_item->>'unit_price_snap')::NUMERIC(15,2), COALESCE((v_item->>'line_discount')::NUMERIC(15,2), 0),
      v_line_total, NULLIF(v_item->>'bars_count', '')::INTEGER, NULLIF(v_item->>'weight_kg', '')::NUMERIC(15,3),
      COALESCE((v_item->>'is_scrap')::BOOLEAN, false), NULLIF(v_item->>'scrap_reason', ''),
      NULLIF(v_item->>'line_notes', ''), COALESCE((v_item->>'custom_price_override')::BOOLEAN, false),
      v_line_rate, v_line_vat
    );
  END LOOP;

  v_total := GREATEST(0, v_subtotal - COALESCE(p_discount_amount, 0) + COALESCE(p_freight_charge, 0) + v_tax_amount);

  UPDATE public.sales_invoices
  SET customer_id = p_customer_id, sub_customer_id = p_sub_customer_id, warehouse_id = p_warehouse_id,
      invoice_date = p_invoice_date, payment_type = p_payment_type, subtotal = v_subtotal,
      discount_amount = COALESCE(p_discount_amount, 0), freight_charge = COALESCE(p_freight_charge, 0),
      tax_amount = v_tax_amount, vat_rate = v_company_rate, total_amount = v_total,
      paid_amount = COALESCE(p_paid_amount, 0), notes = p_notes,
      status = CASE WHEN v_old_status IN ('APPROVED', 'COMPLETED') THEN 'DRAFT' ELSE v_old_status END,
      last_edited_by = p_edited_by, last_edited_at = now(), edit_reason = p_edit_reason, updated_at = now()
  WHERE id = p_invoice_id;

  IF v_old_status IN ('APPROVED', 'COMPLETED') THEN
    PERFORM public.rpc_approve_sales_invoice(p_invoice_id, p_edited_by);
  END IF;

  INSERT INTO public.audit_logs (organization_id, user_id, action, entity_name, entity_id, old_values, new_values)
  VALUES (
    v_inv.organization_id, p_edited_by, 'EDIT_INVOICE', 'sales_invoices', p_invoice_id,
    jsonb_build_object('header', row_to_json(v_inv), 'lines', COALESCE(v_old_lines, '[]'::JSONB)),
    jsonb_build_object('reason', p_edit_reason, 'new_total', v_total, 'new_paid', p_paid_amount, 'lines', p_lines)
  );

  RETURN jsonb_build_object('success', true, 'invoice_id', p_invoice_id, 'new_total', v_total);
END;
$function$;

-- 5f. Supplier Two-Way Transactions, Payments, Refunds, & Cancellation (Item 2 & 14)
CREATE OR REPLACE FUNCTION public.rpc_create_supplier_transaction_core(p_org_id uuid, p_supplier_id uuid, p_warehouse_id uuid, p_cashbox_id uuid, p_tx_type character varying, p_tx_date date, p_amount numeric, p_notes text, p_lines jsonb, p_created_by uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_tx_id UUID;
  v_tx_num VARCHAR;
  v_total NUMERIC(15,2) := COALESCE(p_amount, 0);
  v_item JSONB;
  v_prod RECORD;
  v_line_amt NUMERIC(15,2);
  v_doc_at TIMESTAMPTZ;
BEGIN
  IF auth.uid() IS NULL OR auth.uid() <> p_created_by THEN
    RAISE EXCEPTION 'يجب المصادقة لتنفيذ حركة المورد';
  END IF;

  v_doc_at := (p_tx_date::timestamp + time '12:00:00') AT TIME ZONE 'Africa/Cairo';
  v_tx_num := public.get_next_document_number(p_org_id, 'SUPTX', 'SUP');

  IF jsonb_array_length(COALESCE(p_lines, '[]'::jsonb)) > 0 THEN
    v_total := 0;
    FOR v_item IN SELECT * FROM jsonb_array_elements(p_lines) LOOP
      v_total := v_total + ((v_item->>'quantity')::NUMERIC(15,3) * (v_item->>'unit_price')::NUMERIC(15,2));
    END LOOP;
  END IF;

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

  -- SUPPLIER_REFUND restores supplier balance (+ v_total), all outbound/credit ops reduce payable (- v_total)
  UPDATE public.suppliers
  SET current_balance = current_balance + CASE WHEN p_tx_type = 'SUPPLIER_REFUND' THEN v_total ELSE -v_total END,
      updated_at = now()
  WHERE id = p_supplier_id;

  INSERT INTO public.audit_logs (organization_id, user_id, action, entity_name, entity_id, new_values)
  VALUES (p_org_id, p_created_by, 'SUPPLIER_' || p_tx_type, 'supplier_transactions', v_tx_id,
    jsonb_build_object('tx_number', v_tx_num, 'supplier_id', p_supplier_id, 'amount', v_total));

  RETURN jsonb_build_object('success', true, 'id', v_tx_id, 'tx_number', v_tx_num, 'total_amount', v_total);
END;
$function$;

CREATE OR REPLACE FUNCTION public.rpc_create_supplier_transaction(p_org_id uuid, p_supplier_id uuid, p_warehouse_id uuid, p_cashbox_id uuid, p_tx_type character varying, p_tx_date date, p_amount numeric, p_notes text, p_lines jsonb, p_created_by uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_profile_org_id UUID;
  v_role_code VARCHAR;
  v_permissions JSONB;
  v_line JSONB;
BEGIN
  IF auth.uid() IS NULL OR p_created_by IS DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION 'يجب تسجيل الدخول لتنفيذ حركة المورد';
  END IF;

  SELECT organization_id, role_code, permissions_json INTO v_profile_org_id, v_role_code, v_permissions
  FROM public.profiles WHERE id = auth.uid() AND is_active = true;

  IF v_profile_org_id IS NULL OR v_profile_org_id <> p_org_id THEN
    RAISE EXCEPTION 'المؤسسة المحددة لا تتبع المستخدم الحالي';
  END IF;

  IF v_role_code <> 'ADMIN'
     AND COALESCE(v_permissions -> 'purchases_create', 'false'::jsonb) <> 'true'::jsonb
     AND COALESCE(v_permissions -> 'finance_payment', 'false'::jsonb) <> 'true'::jsonb THEN
    RAISE EXCEPTION 'ليس لديك صلاحية تنفيذ حركات الموردين';
  END IF;

  IF p_tx_type NOT IN ('SUPPLIER_RETURN', 'SCRAP_BARTER_OUT', 'ADVANCE_PAYMENT', 'BONUS_CREDIT', 'SUPPLIER_REFUND')
     OR COALESCE(p_amount, 0) < 0 THEN
    RAISE EXCEPTION 'بيانات حركة المورد غير صالحة';
  END IF;

  IF p_tx_type IN ('ADVANCE_PAYMENT', 'SUPPLIER_REFUND') AND p_cashbox_id IS NULL THEN
    RAISE EXCEPTION 'يجب تحديد الخزينة أو الحساب البنكي لتنفيذ الحركة المالية للمورد';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.suppliers WHERE id = p_supplier_id AND organization_id = p_org_id) THEN
    RAISE EXCEPTION 'المورد لا يتبع المؤسسة الحالية';
  END IF;

  IF p_warehouse_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.warehouses WHERE id = p_warehouse_id AND organization_id = p_org_id AND is_active = true
  ) THEN
    RAISE EXCEPTION 'المخزن لا يتبع المؤسسة الحالية أو غير نشط';
  END IF;

  IF p_cashbox_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.cashboxes WHERE id = p_cashbox_id AND organization_id = p_org_id
  ) THEN
    RAISE EXCEPTION 'الخزينة لا تتبع المؤسسة الحالية';
  END IF;

  FOR v_line IN SELECT line.element FROM jsonb_array_elements(COALESCE(p_lines, '[]'::jsonb)) AS line(element)
  LOOP
    IF COALESCE((v_line ->> 'quantity')::NUMERIC, 0) <= 0
       OR COALESCE((v_line ->> 'unit_price')::NUMERIC, -1) < 0
       OR NOT EXISTS (SELECT 1 FROM public.products WHERE id = (v_line ->> 'product_id')::UUID AND organization_id = p_org_id)
       OR NOT EXISTS (SELECT 1 FROM public.units WHERE id = (v_line ->> 'unit_id')::UUID) THEN
      RAISE EXCEPTION 'أحد بنود حركة المورد غير صالح للمؤسسة الحالية';
    END IF;
  END LOOP;

  RETURN public.rpc_create_supplier_transaction_core(
    p_org_id, p_supplier_id, p_warehouse_id, p_cashbox_id, p_tx_type,
    p_tx_date, p_amount, p_notes, p_lines, p_created_by
  );
END;
$function$;

-- Missing rpc_cancel_supplier_transaction (called by masters.ts!)
CREATE OR REPLACE FUNCTION public.rpc_cancel_supplier_transaction(p_tx_id uuid, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_profile RECORD;
  v_tx RECORD;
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

  v_doc_at := (v_tx.tx_date::timestamp + time '12:00:00') AT TIME ZONE 'Africa/Cairo';

  -- Reverse supplier balance
  UPDATE public.suppliers
  SET current_balance = current_balance + CASE WHEN v_tx.tx_type = 'SUPPLIER_REFUND' THEN -v_tx.total_amount ELSE v_tx.total_amount END,
      updated_at = now()
  WHERE id = v_tx.supplier_id;

  -- Reverse cashbox if ADVANCE_PAYMENT or SUPPLIER_REFUND
  IF v_tx.tx_type = 'ADVANCE_PAYMENT' AND v_tx.cashbox_id IS NOT NULL AND v_tx.total_amount > 0 THEN
    INSERT INTO public.cash_movements (organization_id, cashbox_id, movement_type, amount, source_doc_type, source_doc_id, notes, created_by)
    VALUES (v_tx.organization_id, v_tx.cashbox_id, 'RECEIPT', v_tx.total_amount, 'SUPPLIER_TX_REVERSAL', v_tx.id, 'عكس دفعة مقدمة للمورد ' || v_tx.tx_number || ': ' || btrim(p_reason), auth.uid());
    UPDATE public.cashboxes SET current_balance = current_balance + v_tx.total_amount WHERE id = v_tx.cashbox_id;
  ELSIF v_tx.tx_type = 'SUPPLIER_REFUND' AND v_tx.cashbox_id IS NOT NULL AND v_tx.total_amount > 0 THEN
    INSERT INTO public.cash_movements (organization_id, cashbox_id, movement_type, amount, source_doc_type, source_doc_id, notes, created_by)
    VALUES (v_tx.organization_id, v_tx.cashbox_id, 'PAYMENT', v_tx.total_amount, 'SUPPLIER_TX_REVERSAL', v_tx.id, 'عكس استرداد من المورد ' || v_tx.tx_number || ': ' || btrim(p_reason), auth.uid());
    UPDATE public.cashboxes SET current_balance = current_balance - v_tx.total_amount WHERE id = v_tx.cashbox_id;
  END IF;

  -- Reverse stock movements if return/scrap barter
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
$function$;

-- Atomic supplier payment/refund RPC (Item 2)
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

-- 5g. Reservation Cancel & Edit RPCs (Item 5)
CREATE OR REPLACE FUNCTION public.rpc_cancel_reservation(
  p_reservation_id uuid,
  p_reason text,
  p_refund_mode varchar,
  p_cashbox_id uuid DEFAULT NULL
)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_profile RECORD;
  v_res RECORD;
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

    INSERT INTO public.cash_movements (organization_id, cashbox_id, movement_type, amount, source_doc_type, source_doc_id, notes, created_by)
    VALUES (v_res.organization_id, v_target_cashbox_id, 'PAYMENT', v_paid, 'RESERVATION_REFUND', v_res.id, 'رد عربون حجز ملغى رقم ' || v_res.reservation_number || ': ' || btrim(p_reason), auth.uid());

    UPDATE public.cashboxes SET current_balance = current_balance - v_paid WHERE id = v_target_cashbox_id;

    -- Receipt originally reduced customer.current_balance; returning cash restores it back so no double credit occurs
    IF v_res.customer_id IS NOT NULL THEN
      UPDATE public.customers SET current_balance = current_balance + v_paid, updated_at = now() WHERE id = v_res.customer_id;
    END IF;
  ELSIF v_paid > 0 AND p_refund_mode = 'CREDIT_CUSTOMER' THEN
    -- Deposit remains on customer account as credit (already credited when receipt was approved)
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
$function$;

-- 5h. Employee Ledger & Contractor Settlement RPCs (Items 10, 11)
CREATE OR REPLACE FUNCTION public.rpc_record_employee_ledger(
  p_org_id uuid,
  p_employee_id uuid,
  p_entry_date date,
  p_entry_type varchar,
  p_amount numeric,
  p_cashbox_id uuid DEFAULT NULL,
  p_reference_doc_type varchar DEFAULT NULL,
  p_reference_doc_id uuid DEFAULT NULL,
  p_notes text DEFAULT NULL
)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_actor RECORD;
  v_emp RECORD;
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

  -- SALARY & COMMISSION accrue owed payable (+); ADVANCE, DEDUCTION, SETTLEMENT reduce payable (-)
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
$function$;

CREATE OR REPLACE FUNCTION public.rpc_record_contractor_settlement(
  p_org_id uuid,
  p_contractor_id uuid,
  p_entry_date date,
  p_amount numeric,
  p_cashbox_id uuid,
  p_notes text DEFAULT NULL
)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_actor RECORD;
  v_con RECORD;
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
$function$;

-- 5i. rpc_edit_reservation (Item 5)
CREATE OR REPLACE FUNCTION public.rpc_edit_reservation(
  p_reservation_id uuid,
  p_warehouse_id uuid,
  p_sub_customer_id uuid,
  p_reservation_date date,
  p_expiry_date date,
  p_discount_amount numeric,
  p_freight_charge numeric,
  p_notes text,
  p_lines jsonb
)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_profile RECORD;
  v_res RECORD;
  v_has_fulfilled BOOLEAN;
  v_item JSONB;
  v_prod RECORD;
  v_subtotal NUMERIC(15,2) := 0;
  v_total NUMERIC(15,2);
  v_conv NUMERIC(18,6);
  v_entered NUMERIC(15,3);
  v_base NUMERIC(15,3);
  v_line_amt NUMERIC(15,2);
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'يجب تسجيل الدخول لتعديل الحجز'; END IF;
  SELECT * INTO v_profile FROM public.profiles WHERE id = auth.uid() AND is_active = true;
  IF v_profile.id IS NULL THEN RAISE EXCEPTION 'حساب الموظف غير موجود أو غير نشط'; END IF;
  IF v_profile.role_code <> 'ADMIN' AND NOT public.user_has_any_permission(ARRAY['sales_edit', 'sales_create']) THEN
    RAISE EXCEPTION 'ليس لديك صلاحية تعديل الحجوزات';
  END IF;

  SELECT * INTO v_res FROM public.reservations WHERE id = p_reservation_id AND organization_id = v_profile.organization_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'الحجز غير موجود بالمؤسسة الحالية'; END IF;
  IF v_res.status IN ('CANCELLED', 'COMPLETED') THEN
    RAISE EXCEPTION 'لا يمكن تعديل حجز ملغى أو مكتمل الصرف';
  END IF;
  IF jsonb_typeof(p_lines) IS DISTINCT FROM 'array' OR jsonb_array_length(p_lines) = 0 THEN
    RAISE EXCEPTION 'يجب إضافة صنف واحد على الأقل في الحجز';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.reservation_lines WHERE reservation_id = p_reservation_id AND COALESCE(fulfilled_base_qty, 0) > 0
  ) INTO v_has_fulfilled;

  IF v_has_fulfilled THEN
    RAISE EXCEPTION 'لا يمكن تعديل بنود حجز تم صرف جزء منه بفواتير سابقة؛ أنشئ حجزا جديدا للكمية الإضافية';
  END IF;

  DELETE FROM public.reservation_lines WHERE reservation_id = p_reservation_id;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_lines)
  LOOP
    SELECT id, name_ar INTO v_prod FROM public.products WHERE id = (v_item->>'product_id')::UUID AND organization_id = v_profile.organization_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'أحد الأصناف غير موجود بالمؤسسة الحالية'; END IF;

    v_entered := (v_item->>'entered_quantity')::NUMERIC(15,3);
    v_conv := COALESCE((v_item->>'conversion_factor')::NUMERIC(18,6), 1.0);
    v_base := COALESCE((v_item->>'base_quantity')::NUMERIC(15,3), ROUND(v_entered * v_conv, 3));
    v_line_amt := ROUND((v_entered * (v_item->>'unit_price')::NUMERIC(15,2)) - COALESCE((v_item->>'line_discount')::NUMERIC(15,2), 0), 2);
    IF v_entered <= 0 OR v_line_amt < 0 THEN
      RAISE EXCEPTION 'الكمية أو قيمة البند غير صالحة في الحجز';
    END IF;
    v_subtotal := v_subtotal + v_line_amt;

    INSERT INTO public.reservation_lines (
      reservation_id, product_id, product_size_id, size_label_snap, product_name_snap,
      entered_quantity, entered_unit_id, conversion_factor, base_quantity, fulfilled_base_qty,
      bars_count, weight_kg, unit_price_snap, line_discount, total_line_amount, is_scrap, scrap_reason, line_notes
    ) VALUES (
      p_reservation_id, v_prod.id,
      NULLIF(v_item->>'product_size_id', '')::UUID, NULLIF(v_item->>'size_label_snap', ''),
      v_prod.name_ar || CASE WHEN COALESCE((v_item->>'is_scrap')::BOOLEAN, false) THEN ' [تالف]' ELSE '' END,
      v_entered, (v_item->>'entered_unit_id')::UUID, v_conv, v_base, 0,
      NULLIF(v_item->>'bars_count', '')::INTEGER, NULLIF(v_item->>'weight_kg', '')::NUMERIC(15,3),
      (v_item->>'unit_price')::NUMERIC(15,2), COALESCE((v_item->>'line_discount')::NUMERIC(15,2), 0),
      v_line_amt, COALESCE((v_item->>'is_scrap')::BOOLEAN, false), NULLIF(v_item->>'scrap_reason', ''), NULLIF(v_item->>'line_notes', '')
    );
  END LOOP;

  v_total := GREATEST(0, ROUND(v_subtotal - COALESCE(p_discount_amount, 0) + COALESCE(p_freight_charge, 0), 2));

  UPDATE public.reservations
  SET warehouse_id = COALESCE(p_warehouse_id, warehouse_id),
      sub_customer_id = p_sub_customer_id,
      reservation_date = COALESCE(p_reservation_date, reservation_date),
      expiry_date = p_expiry_date,
      subtotal = v_subtotal,
      discount_amount = COALESCE(p_discount_amount, 0),
      freight_charge = COALESCE(p_freight_charge, 0),
      total_amount = v_total,
      notes = p_notes,
      updated_at = now()
  WHERE id = p_reservation_id;

  INSERT INTO public.audit_logs (organization_id, user_id, action, entity_name, entity_id, new_values)
  VALUES (v_res.organization_id, auth.uid(), 'EDIT_RESERVATION', 'reservations', p_reservation_id,
    jsonb_build_object('reservation_number', v_res.reservation_number, 'old_total', v_res.total_amount, 'new_total', v_total));

  RETURN jsonb_build_object('success', true, 'reservation_id', p_reservation_id, 'total_amount', v_total);
END;
$function$;
