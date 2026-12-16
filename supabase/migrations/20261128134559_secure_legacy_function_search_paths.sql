ALTER FUNCTION public.get_next_document_number(UUID, VARCHAR, VARCHAR)
	SET search_path = public, pg_temp;
ALTER FUNCTION public.prevent_financial_hard_delete()
	SET search_path = public, pg_temp;
ALTER FUNCTION public.prevent_financial_ledger_update()
	SET search_path = public, pg_temp;
ALTER FUNCTION public.prevent_financial_truncate()
	SET search_path = public, pg_temp;
ALTER FUNCTION public.prevent_sales_invoice_fact_update()
	SET search_path = public, pg_temp;
ALTER FUNCTION public.prevent_sales_invoice_line_fact_update()
	SET search_path = public, pg_temp;
ALTER FUNCTION public.rpc_create_delivery_order(UUID, UUID, UUID, TEXT, VARCHAR, TEXT, JSONB)
	SET search_path = public, pg_temp;
ALTER FUNCTION public.rpc_process_sales_return(UUID, DATE, TEXT, VARCHAR, UUID, UUID, JSONB)
	SET search_path = public, pg_temp;
ALTER FUNCTION public.rpc_receive_goods_with_layers(UUID)
	SET search_path = public, pg_temp;
ALTER FUNCTION public.rpc_update_delivery_status(UUID, VARCHAR, TEXT, TEXT)
	SET search_path = public, pg_temp;
