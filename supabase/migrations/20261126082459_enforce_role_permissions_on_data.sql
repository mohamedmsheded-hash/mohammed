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
      ('products', ARRAY['page_products_view','page_sales_view','page_purchases_view','page_inventory_view','page_quotes_view','pricing_edit','pricing_add_product','sales_create','purchases_create']::TEXT[], ARRAY['pricing_add_product']::TEXT[], ARRAY['pricing_edit']::TEXT[]),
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
    SELECT string_agg(format('public.user_has_permission(%L)', permission_code), ' OR ')
      INTO read_expression
      FROM unnest(policy_rule.read_permissions) AS codes(permission_code);
    SELECT COALESCE(string_agg(format('public.user_has_permission(%L)', permission_code), ' OR '), 'false')
      INTO insert_expression
      FROM unnest(policy_rule.insert_permissions) AS codes(permission_code);
    SELECT COALESCE(string_agg(format('public.user_has_permission(%L)', permission_code), ' OR '), 'false')
      INTO update_expression
      FROM unnest(policy_rule.update_permissions) AS codes(permission_code);

    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', policy_rule.table_name);
    EXECUTE format('DROP POLICY IF EXISTS rbac_select_%I ON public.%I', policy_rule.table_name, policy_rule.table_name);
    EXECUTE format('CREATE POLICY rbac_select_%I ON public.%I AS RESTRICTIVE FOR SELECT TO authenticated USING (%s)', policy_rule.table_name, policy_rule.table_name, read_expression);
    EXECUTE format('DROP POLICY IF EXISTS rbac_insert_%I ON public.%I', policy_rule.table_name, policy_rule.table_name);
    EXECUTE format('CREATE POLICY rbac_insert_%I ON public.%I AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK (%s)', policy_rule.table_name, policy_rule.table_name, insert_expression);
    EXECUTE format('DROP POLICY IF EXISTS rbac_update_%I ON public.%I', policy_rule.table_name, policy_rule.table_name);
    EXECUTE format('CREATE POLICY rbac_update_%I ON public.%I AS RESTRICTIVE FOR UPDATE TO authenticated USING (%s) WITH CHECK (%s)', policy_rule.table_name, policy_rule.table_name, update_expression, update_expression);
    EXECUTE format('DROP POLICY IF EXISTS rbac_delete_%I ON public.%I', policy_rule.table_name, policy_rule.table_name);
    EXECUTE format('CREATE POLICY rbac_delete_%I ON public.%I AS RESTRICTIVE FOR DELETE TO authenticated USING (false)', policy_rule.table_name, policy_rule.table_name);
  END LOOP;
END;
$$;