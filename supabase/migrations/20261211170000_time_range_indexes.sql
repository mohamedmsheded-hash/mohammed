-- Historical ERP queries must stay bounded by organization and date range.
CREATE INDEX IF NOT EXISTS idx_sales_invoices_org_invoice_date
  ON public.sales_invoices (organization_id, invoice_date DESC);
CREATE INDEX IF NOT EXISTS idx_sales_invoices_org_status_date
  ON public.sales_invoices (organization_id, status, invoice_date DESC);
CREATE INDEX IF NOT EXISTS idx_sales_invoices_org_number
  ON public.sales_invoices (organization_id, invoice_number);

CREATE INDEX IF NOT EXISTS idx_reservations_org_reservation_date
  ON public.reservations (organization_id, reservation_date DESC);
CREATE INDEX IF NOT EXISTS idx_goods_receipts_org_receipt_date
  ON public.goods_receipts (organization_id, receipt_date DESC);
CREATE INDEX IF NOT EXISTS idx_purchase_orders_org_order_date
  ON public.purchase_orders (organization_id, order_date DESC);
CREATE INDEX IF NOT EXISTS idx_sales_returns_org_return_date
  ON public.sales_returns (organization_id, return_date DESC);
CREATE INDEX IF NOT EXISTS idx_delivery_orders_org_created
  ON public.delivery_orders (organization_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_expenses_org_expense_date
  ON public.expenses (organization_id, expense_date DESC);
CREATE INDEX IF NOT EXISTS idx_receipts_org_receipt_date
  ON public.receipts (organization_id, receipt_date DESC);
CREATE INDEX IF NOT EXISTS idx_stock_movements_org_movement_at
  ON public.stock_movements (organization_id, movement_at DESC);
CREATE INDEX IF NOT EXISTS idx_quotations_org_quote_date
  ON public.quotations (organization_id, quote_date DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_org_created
  ON public.audit_logs (organization_id, created_at DESC);
