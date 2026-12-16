-- ==============================================================================
-- 20261128000001_postgres_query_and_index_optimizations.sql
-- Supabase Postgres Best Practices:
--   1. RLS InitPlan optimization ((SELECT auth.uid()) & single-pass permission check)
--   2. Missing foreign key indexes
--   3. Composite, covering (INCLUDE), and partial indexes matching query patterns
--   4. Server-side stock aggregation RPCs to avoid transferring raw movement rows
-- ==============================================================================

-- ==============================================================================
-- 1. RLS HELPER FUNCTIONS (InitPlan Caching + Search Path Hardening)
-- ==============================================================================

CREATE OR REPLACE FUNCTION public.auth_org_id()
RETURNS UUID
LANGUAGE SQL
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT organization_id
  FROM public.profiles
  WHERE id = (SELECT auth.uid());
$$;

CREATE OR REPLACE FUNCTION public.user_has_permission(p_permission_code VARCHAR)
RETURNS BOOLEAN
LANGUAGE SQL
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE((
    SELECT profile.role_code = 'ADMIN'
      OR profile.permissions_json -> p_permission_code = 'true'::jsonb
    FROM public.profiles profile
    WHERE profile.id = (SELECT auth.uid())
      AND profile.is_active = true
  ), false);
$$;

CREATE OR REPLACE FUNCTION public.user_has_any_permission(p_permission_codes TEXT[])
RETURNS BOOLEAN
LANGUAGE SQL
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE((
    SELECT profile.role_code = 'ADMIN'
      OR EXISTS (
        SELECT 1
        FROM unnest(p_permission_codes) AS code
        WHERE profile.permissions_json -> code = 'true'::jsonb
      )
    FROM public.profiles profile
    WHERE profile.id = (SELECT auth.uid())
      AND profile.is_active = true
  ), false);
$$;

CREATE OR REPLACE FUNCTION public.user_can_access_warehouse(p_warehouse_id UUID, p_mode VARCHAR)
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_uid UUID := (SELECT auth.uid());
    v_role_code VARCHAR;
BEGIN
    SELECT role_code INTO v_role_code
    FROM public.profiles
    WHERE id = v_uid;

    IF v_role_code IN ('ADMIN', 'GENERAL_MANAGER') THEN
        RETURN true;
    END IF;

    IF p_mode = 'ISSUE' THEN
        RETURN EXISTS (
            SELECT 1 FROM public.user_warehouse_access
            WHERE user_id = v_uid
              AND warehouse_id = p_warehouse_id
              AND can_issue = true
        );
    ELSIF p_mode = 'RECEIVE' THEN
        RETURN EXISTS (
            SELECT 1 FROM public.user_warehouse_access
            WHERE user_id = v_uid
              AND warehouse_id = p_warehouse_id
              AND can_receive = true
        );
    ELSE
        RETURN EXISTS (
            SELECT 1 FROM public.user_warehouse_access
            WHERE user_id = v_uid
              AND warehouse_id = p_warehouse_id
        );
    END IF;
END;
$$;

-- Replace multi-call OR'd RBAC restrictive policies with single user_has_any_permission() calls
DO $$
DECLARE
  policy_rule RECORD;
  read_expression TEXT;
  insert_expression TEXT;
  update_expression TEXT;
BEGIN
  FOR policy_rule IN
    SELECT * FROM (VALUES
      ('organizations', ARRAY['page_dashboard_view','admin_system_settings']::TEXT[], ARRAY['admin_system_settings']::TEXT[], ARRAY['admin_system_settings']::TEXT[]),
      ('branches', ARRAY['page_branches_view','admin_system_settings','sales_create','purchases_create','inventory_transfer']::TEXT[], ARRAY['admin_system_settings']::TEXT[], ARRAY['admin_system_settings']::TEXT[]),
      ('warehouses', ARRAY['page_inventory_view','page_sales_view','page_purchases_view','inventory_dispatch','inventory_transfer','purchases_create','sales_create']::TEXT[], ARRAY['admin_system_settings']::TEXT[], ARRAY['admin_system_settings']::TEXT[]),
      ('products', ARRAY['page_products_view','page_sales_view','page_purchases_view','page_inventory_view','page_quotes_view','pricing_edit','pricing_add_product','sales_create','purchases_create']::TEXT[], ARRAY['pricing_add_product']::TEXT[], ARRAY['pricing_edit']::TEXT[]),
      ('product_categories', ARRAY['page_products_view','page_sales_view','page_purchases_view','pricing_edit','pricing_add_product','sales_create','purchases_create']::TEXT[], ARRAY['pricing_add_product']::TEXT[], ARRAY['pricing_edit']::TEXT[]),
      ('product_price_history', ARRAY['page_products_view','pricing_edit','sales_create']::TEXT[], ARRAY['pricing_edit']::TEXT[], ARRAY[]::TEXT[]),
      ('customers', ARRAY['page_customers_view','page_sales_view','page_quotes_view','sales_create','sales_cancel']::TEXT[], ARRAY['sales_create']::TEXT[], ARRAY['sales_create']::TEXT[]),
      ('suppliers', ARRAY['page_suppliers_view','page_purchases_view','purchases_create','finance_payment']::TEXT[], ARRAY['purchases_create']::TEXT[], ARRAY['purchases_create']::TEXT[]),
      ('stock_movements', ARRAY['page_inventory_view','page_sales_view','page_purchases_view','page_reports_view','inventory_dispatch','inventory_transfer','inventory_adjust','purchases_create','sales_approve','reports_view_profit']::TEXT[], ARRAY['inventory_dispatch','inventory_adjust','purchases_create','sales_approve']::TEXT[], ARRAY[]::TEXT[]),
      ('sales_invoices', ARRAY['page_sales_view','page_reports_view','sales_create','sales_approve','sales_edit','sales_cancel','reports_view_profit','reports_view_debts']::TEXT[], ARRAY['sales_create']::TEXT[], ARRAY['sales_approve','sales_edit','sales_cancel']::TEXT[]),
      ('sales_invoice_lines', ARRAY['page_sales_view','page_reports_view','sales_create','sales_approve','sales_edit','reports_view_profit']::TEXT[], ARRAY['sales_create']::TEXT[], ARRAY['sales_edit']::TEXT[]),
      ('sales_returns', ARRAY['page_returns_view','page_sales_view','sales_cancel']::TEXT[], ARRAY['sales_cancel']::TEXT[], ARRAY['sales_cancel']::TEXT[]),
      ('sales_return_lines', ARRAY['page_returns_view','page_sales_view','sales_cancel']::TEXT[], ARRAY['sales_cancel']::TEXT[], ARRAY['sales_cancel']::TEXT[]),
      ('goods_receipts', ARRAY['page_purchases_view','page_inventory_view','purchases_create','purchases_weighbridge','purchases_landed_cost']::TEXT[], ARRAY['purchases_create']::TEXT[], ARRAY['purchases_weighbridge','purchases_landed_cost']::TEXT[]),
      ('goods_receipt_lines', ARRAY['page_purchases_view','page_inventory_view','purchases_create','purchases_weighbridge','purchases_landed_cost']::TEXT[], ARRAY['purchases_create']::TEXT[], ARRAY['purchases_weighbridge','purchases_landed_cost']::TEXT[]),
      ('cashboxes', ARRAY['page_finance_view','page_sales_view','page_expenses_view','finance_receipt','finance_payment','finance_view_ledger','sales_create']::TEXT[], ARRAY['admin_system_settings']::TEXT[], ARRAY['admin_system_settings']::TEXT[]),
      ('cash_movements', ARRAY['page_finance_view','page_reports_view','finance_receipt','finance_payment','finance_view_ledger']::TEXT[], ARRAY['finance_receipt','finance_payment']::TEXT[], ARRAY[]::TEXT[]),
      ('cash_sessions', ARRAY['page_finance_view','finance_close_shift','finance_view_ledger']::TEXT[], ARRAY['finance_close_shift']::TEXT[], ARRAY['finance_close_shift']::TEXT[]),
      ('receipts', ARRAY['page_finance_view','page_sales_view','finance_receipt','finance_view_ledger']::TEXT[], ARRAY['finance_receipt']::TEXT[], ARRAY['finance_receipt']::TEXT[]),
      ('receipt_payment_splits', ARRAY['page_finance_view','finance_receipt','finance_view_ledger']::TEXT[], ARRAY['finance_receipt']::TEXT[], ARRAY[]::TEXT[]),
      ('payments', ARRAY['page_finance_view','page_suppliers_view','page_expenses_view','finance_payment','finance_view_ledger']::TEXT[], ARRAY['finance_payment']::TEXT[], ARRAY['finance_payment']::TEXT[]),
      ('payment_methods', ARRAY['page_finance_view','page_sales_view','finance_receipt','finance_payment']::TEXT[], ARRAY['admin_system_settings']::TEXT[], ARRAY['admin_system_settings']::TEXT[]),
      ('delivery_orders', ARRAY['page_delivery_view','page_sales_view','inventory_dispatch','sales_approve']::TEXT[], ARRAY['inventory_dispatch']::TEXT[], ARRAY['inventory_dispatch']::TEXT[]),
      ('drivers', ARRAY['page_delivery_view','inventory_dispatch']::TEXT[], ARRAY['admin_system_settings']::TEXT[], ARRAY['admin_system_settings']::TEXT[]),
      ('vehicles', ARRAY['page_delivery_view','inventory_dispatch']::TEXT[], ARRAY['admin_system_settings']::TEXT[], ARRAY['admin_system_settings']::TEXT[]),
      ('expenses', ARRAY['page_expenses_view','page_finance_view','finance_payment']::TEXT[], ARRAY['finance_payment']::TEXT[], ARRAY['finance_payment']::TEXT[]),
      ('inventory_snapshots', ARRAY['page_inventory_view','page_reports_view','reports_view_profit','reports_view_debts']::TEXT[], ARRAY['admin_system_settings']::TEXT[], ARRAY['admin_system_settings']::TEXT[]),
      ('reservations', ARRAY['page_quotes_view','page_sales_view','sales_create','sales_edit','sales_cancel']::TEXT[], ARRAY['sales_create']::TEXT[], ARRAY['sales_edit','sales_cancel']::TEXT[]),
      ('reservation_lines', ARRAY['page_quotes_view','page_sales_view','sales_create','sales_edit','sales_cancel']::TEXT[], ARRAY['sales_create']::TEXT[], ARRAY['sales_edit','sales_cancel']::TEXT[]),
      ('quotations', ARRAY['page_quotes_view','page_sales_view','sales_create','sales_edit']::TEXT[], ARRAY['sales_create']::TEXT[], ARRAY['sales_edit']::TEXT[]),
      ('supplier_transactions', ARRAY['page_suppliers_view','page_purchases_view','page_finance_view','purchases_create','finance_payment']::TEXT[], ARRAY['purchases_create','finance_payment']::TEXT[], ARRAY['purchases_create','finance_payment']::TEXT[]),
      ('supplier_transaction_lines', ARRAY['page_suppliers_view','page_purchases_view','purchases_create','finance_payment']::TEXT[], ARRAY['purchases_create','finance_payment']::TEXT[], ARRAY['purchases_create','finance_payment']::TEXT[]),
      ('audit_logs', ARRAY['page_activity_view','admin_system_settings']::TEXT[], ARRAY['page_dashboard_view','sales_create','purchases_create','inventory_dispatch','finance_receipt','finance_payment','admin_system_settings']::TEXT[], ARRAY[]::TEXT[])
    ) AS rules(table_name, read_permissions, insert_permissions, update_permissions)
  LOOP
    read_expression := format('public.user_has_any_permission(%L::text[])', policy_rule.read_permissions);
    insert_expression := CASE
      WHEN coalesce(array_length(policy_rule.insert_permissions, 1), 0) = 0 THEN 'false'
      ELSE format('public.user_has_any_permission(%L::text[])', policy_rule.insert_permissions)
    END;
    update_expression := CASE
      WHEN coalesce(array_length(policy_rule.update_permissions, 1), 0) = 0 THEN 'false'
      ELSE format('public.user_has_any_permission(%L::text[])', policy_rule.update_permissions)
    END;

    EXECUTE format('DROP POLICY IF EXISTS rbac_select_%I ON public.%I', policy_rule.table_name, policy_rule.table_name);
    EXECUTE format('CREATE POLICY rbac_select_%I ON public.%I AS RESTRICTIVE FOR SELECT TO authenticated USING (%s)', policy_rule.table_name, policy_rule.table_name, read_expression);
    EXECUTE format('DROP POLICY IF EXISTS rbac_insert_%I ON public.%I', policy_rule.table_name, policy_rule.table_name);
    EXECUTE format('CREATE POLICY rbac_insert_%I ON public.%I AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK (%s)', policy_rule.table_name, policy_rule.table_name, insert_expression);
    EXECUTE format('DROP POLICY IF EXISTS rbac_update_%I ON public.%I', policy_rule.table_name, policy_rule.table_name);
    EXECUTE format('CREATE POLICY rbac_update_%I ON public.%I AS RESTRICTIVE FOR UPDATE TO authenticated USING (%s) WITH CHECK (%s)', policy_rule.table_name, policy_rule.table_name, update_expression, update_expression);
  END LOOP;
END;
$$;

-- Wrap auth.uid() in (SELECT auth.uid()) on profiles & user_warehouse_access restrictive policies
DROP POLICY IF EXISTS rls_profiles_restrict_select ON public.profiles;
CREATE POLICY rls_profiles_restrict_select ON public.profiles
  AS RESTRICTIVE FOR SELECT TO authenticated
  USING (id = (SELECT auth.uid()) OR public.user_has_permission('admin_manage_users'));

DROP POLICY IF EXISTS rls_profiles_restrict_update ON public.profiles;
CREATE POLICY rls_profiles_restrict_update ON public.profiles
  AS RESTRICTIVE FOR UPDATE TO authenticated
  USING (id = (SELECT auth.uid()) OR public.user_has_permission('admin_manage_users'))
  WITH CHECK (id = (SELECT auth.uid()) OR public.user_has_permission('admin_manage_users'));

DROP POLICY IF EXISTS rls_user_warehouse_access_restrict ON public.user_warehouse_access;
CREATE POLICY rls_user_warehouse_access_restrict ON public.user_warehouse_access
  AS RESTRICTIVE FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()) OR public.user_has_permission('admin_manage_users'));

-- ==============================================================================
-- 2. FOREIGN KEY, COMPOSITE, COVERING & PARTIAL INDEXES
-- ==============================================================================

-- IAM & Tenancy
CREATE INDEX IF NOT EXISTS idx_profiles_org_active ON public.profiles (organization_id, is_active);
CREATE INDEX IF NOT EXISTS idx_profiles_branch_id ON public.profiles (branch_id);
CREATE INDEX IF NOT EXISTS idx_branches_org_active ON public.branches (organization_id, is_active);
CREATE INDEX IF NOT EXISTS idx_warehouses_org_active ON public.warehouses (organization_id, is_active);
CREATE INDEX IF NOT EXISTS idx_warehouses_branch_id ON public.warehouses (branch_id);
CREATE INDEX IF NOT EXISTS idx_user_roles_role_id ON public.user_roles (role_id);
CREATE INDEX IF NOT EXISTS idx_role_permissions_perm_id ON public.role_permissions (permission_id);
CREATE INDEX IF NOT EXISTS idx_user_warehouse_access_wh ON public.user_warehouse_access (warehouse_id);

-- Catalog & Pricing
CREATE INDEX IF NOT EXISTS idx_products_org_active_name ON public.products (organization_id, is_active, name_ar);
CREATE INDEX IF NOT EXISTS idx_products_category_id ON public.products (category_id);
CREATE INDEX IF NOT EXISTS idx_products_brand_id ON public.products (brand_id);
CREATE INDEX IF NOT EXISTS idx_products_base_unit_id ON public.products (base_unit_id);
CREATE INDEX IF NOT EXISTS idx_product_price_history_prod_eff ON public.product_price_history (product_id, effective_at DESC);

-- Inventory & Stock Movements
CREATE INDEX IF NOT EXISTS idx_stock_movements_org_movement_at ON public.stock_movements (organization_id, movement_at DESC);
CREATE INDEX IF NOT EXISTS idx_stock_movements_product_id ON public.stock_movements (product_id);
CREATE INDEX IF NOT EXISTS idx_stock_movements_wh_prod_qty ON public.stock_movements (warehouse_id, product_id) INCLUDE (quantity);
CREATE INDEX IF NOT EXISTS idx_inventory_cost_layers_org_wh_prod ON public.inventory_cost_layers (organization_id, warehouse_id, product_id);
CREATE INDEX IF NOT EXISTS idx_inventory_cost_layers_gr_line ON public.inventory_cost_layers (goods_receipt_line_id);
CREATE INDEX IF NOT EXISTS idx_inventory_snapshots_org_created ON public.inventory_snapshots (organization_id, created_at DESC);

-- Purchasing & Goods Receipts
CREATE INDEX IF NOT EXISTS idx_goods_receipts_org_date ON public.goods_receipts (organization_id, receipt_date DESC);
CREATE INDEX IF NOT EXISTS idx_goods_receipts_supplier_id ON public.goods_receipts (supplier_id);
CREATE INDEX IF NOT EXISTS idx_goods_receipts_warehouse_id ON public.goods_receipts (warehouse_id);
CREATE INDEX IF NOT EXISTS idx_goods_receipt_lines_receipt_id ON public.goods_receipt_lines (goods_receipt_id);
CREATE INDEX IF NOT EXISTS idx_goods_receipt_lines_product_id ON public.goods_receipt_lines (product_id);
CREATE INDEX IF NOT EXISTS idx_goods_receipt_expenses_receipt_id ON public.goods_receipt_expenses (goods_receipt_id);
CREATE INDEX IF NOT EXISTS idx_purchase_orders_org_date ON public.purchase_orders (organization_id, order_date DESC);
CREATE INDEX IF NOT EXISTS idx_purchase_orders_supplier_id ON public.purchase_orders (supplier_id);
CREATE INDEX IF NOT EXISTS idx_purchase_order_lines_po_id ON public.purchase_order_lines (purchase_order_id);
CREATE INDEX IF NOT EXISTS idx_purchase_order_lines_product_id ON public.purchase_order_lines (product_id);
CREATE INDEX IF NOT EXISTS idx_supplier_tx_org_date ON public.supplier_transactions (organization_id, tx_date DESC);
CREATE INDEX IF NOT EXISTS idx_supplier_tx_lines_tx_id ON public.supplier_transaction_lines (supplier_transaction_id);
CREATE INDEX IF NOT EXISTS idx_supplier_tx_lines_product_id ON public.supplier_transaction_lines (product_id);

-- Customers, Sales, Reservations & Returns
CREATE INDEX IF NOT EXISTS idx_customers_parent_balance ON public.customers (organization_id, current_balance DESC)
  WHERE parent_customer_id IS NULL;
CREATE INDEX IF NOT EXISTS idx_sales_invoices_org_created ON public.sales_invoices (organization_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_sales_invoices_customer_id ON public.sales_invoices (customer_id);
CREATE INDEX IF NOT EXISTS idx_sales_invoices_sub_customer_id ON public.sales_invoices (sub_customer_id);
CREATE INDEX IF NOT EXISTS idx_sales_invoices_warehouse_id ON public.sales_invoices (warehouse_id);
CREATE INDEX IF NOT EXISTS idx_sales_invoices_branch_id ON public.sales_invoices (branch_id);
CREATE INDEX IF NOT EXISTS idx_sales_invoices_unpaid ON public.sales_invoices (organization_id, customer_id)
  WHERE remaining_balance > 0 AND status NOT IN ('CANCELLED', 'REVERSED');
CREATE INDEX IF NOT EXISTS idx_sales_invoice_lines_inv_id ON public.sales_invoice_lines (sales_invoice_id);
CREATE INDEX IF NOT EXISTS idx_sales_invoice_lines_product_id ON public.sales_invoice_lines (product_id);
CREATE INDEX IF NOT EXISTS idx_cost_allocations_line_id ON public.cost_allocations (sales_invoice_line_id);
CREATE INDEX IF NOT EXISTS idx_cost_allocations_layer_id ON public.cost_allocations (cost_layer_id);

CREATE INDEX IF NOT EXISTS idx_reservations_org_created ON public.reservations (organization_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_reservations_active_wh ON public.reservations (organization_id, warehouse_id)
  WHERE status IN ('RESERVED', 'PARTIAL_DELIVERY');
CREATE INDEX IF NOT EXISTS idx_reservations_customer_id ON public.reservations (customer_id);
CREATE INDEX IF NOT EXISTS idx_reservation_lines_product_id ON public.reservation_lines (product_id);

CREATE INDEX IF NOT EXISTS idx_sales_returns_org_date ON public.sales_returns (organization_id, return_date DESC);
CREATE INDEX IF NOT EXISTS idx_sales_returns_orig_inv ON public.sales_returns (original_invoice_id);
CREATE INDEX IF NOT EXISTS idx_sales_return_lines_ret_id ON public.sales_return_lines (sales_return_id);
CREATE INDEX IF NOT EXISTS idx_sales_return_lines_orig_line ON public.sales_return_lines (original_line_id);
CREATE INDEX IF NOT EXISTS idx_sales_return_lines_product_id ON public.sales_return_lines (product_id);

CREATE INDEX IF NOT EXISTS idx_quotations_org_date ON public.quotations (organization_id, quote_date DESC);
CREATE INDEX IF NOT EXISTS idx_quotations_customer_id ON public.quotations (customer_id);

-- Finance, Cashboxes & Expenses
CREATE INDEX IF NOT EXISTS idx_cashboxes_org_active ON public.cashboxes (organization_id, is_active);
CREATE INDEX IF NOT EXISTS idx_cash_sessions_org_box_closed_at ON public.cash_sessions (organization_id, cashbox_id, closed_at);
CREATE INDEX IF NOT EXISTS idx_receipts_org_date ON public.receipts (organization_id, receipt_date DESC);
CREATE INDEX IF NOT EXISTS idx_receipts_pending_review ON public.receipts (organization_id, created_at DESC)
  WHERE verification_status = 'PENDING_REVIEW';
CREATE INDEX IF NOT EXISTS idx_receipts_customer_id ON public.receipts (customer_id);
CREATE INDEX IF NOT EXISTS idx_receipts_reservation_id ON public.receipts (reservation_id);
CREATE INDEX IF NOT EXISTS idx_receipts_sales_invoice_id ON public.receipts (sales_invoice_id);
CREATE INDEX IF NOT EXISTS idx_receipts_cashbox_id ON public.receipts (cashbox_id);
CREATE INDEX IF NOT EXISTS idx_receipt_allocations_receipt_id ON public.receipt_allocations (receipt_id);
CREATE INDEX IF NOT EXISTS idx_receipt_allocations_invoice_id ON public.receipt_allocations (sales_invoice_id);
CREATE INDEX IF NOT EXISTS idx_receipt_payment_splits_receipt_id ON public.receipt_payment_splits (receipt_id);
CREATE INDEX IF NOT EXISTS idx_receipt_payment_splits_cashbox_id ON public.receipt_payment_splits (cashbox_id);
CREATE INDEX IF NOT EXISTS idx_payments_org_date ON public.payments (organization_id, payment_date DESC);
CREATE INDEX IF NOT EXISTS idx_payments_supplier_id ON public.payments (supplier_id);
CREATE INDEX IF NOT EXISTS idx_payments_cashbox_id ON public.payments (cashbox_id);
CREATE INDEX IF NOT EXISTS idx_expenses_org_date ON public.expenses (organization_id, expense_date DESC);
CREATE INDEX IF NOT EXISTS idx_expenses_branch_id ON public.expenses (branch_id);
CREATE INDEX IF NOT EXISTS idx_expenses_cashbox_id ON public.expenses (cashbox_id);

-- Delivery & Audit
CREATE INDEX IF NOT EXISTS idx_delivery_orders_org_status_created ON public.delivery_orders (organization_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_delivery_orders_invoice_id ON public.delivery_orders (sales_invoice_id);
CREATE INDEX IF NOT EXISTS idx_delivery_orders_driver_id ON public.delivery_orders (driver_id);
CREATE INDEX IF NOT EXISTS idx_delivery_orders_vehicle_id ON public.delivery_orders (vehicle_id);
CREATE INDEX IF NOT EXISTS idx_delivery_order_lines_order_id ON public.delivery_order_lines (delivery_order_id);
CREATE INDEX IF NOT EXISTS idx_delivery_order_lines_inv_line_id ON public.delivery_order_lines (sales_invoice_line_id);
CREATE INDEX IF NOT EXISTS idx_audit_logs_org_created ON public.audit_logs (organization_id, created_at DESC);

-- ==============================================================================
-- 3. SERVER-SIDE STOCK AGGREGATION RPCs
-- ==============================================================================

CREATE OR REPLACE FUNCTION public.rpc_get_warehouse_product_stock(
  p_warehouse_id UUID,
  p_product_id UUID
)
RETURNS NUMERIC
LANGUAGE SQL
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  SELECT COALESCE(SUM(quantity), 0)
  FROM public.stock_movements
  WHERE warehouse_id = p_warehouse_id
    AND product_id = p_product_id;
$$;
