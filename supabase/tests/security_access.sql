DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'units'
      AND policyname = 'units_authenticated_read'
  ) THEN
    RAISE EXCEPTION 'Authenticated users need the units read policy';
  END IF;

  IF NOT has_table_privilege('authenticated', 'public.units', 'SELECT') THEN
    RAISE EXCEPTION 'Authenticated users need SELECT on units';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'goods_receipt_expenses'
      AND policyname = 'goods_receipt_expenses_org_insert'
  ) THEN
    RAISE EXCEPTION 'Goods receipt expense insertion needs its scoped policy';
  END IF;

  IF has_function_privilege(
    'anon', 'public.rpc_approve_sales_invoice(uuid,uuid)'::regprocedure, 'EXECUTE'
  ) OR has_function_privilege(
    'anon', 'public.rpc_approve_sales_invoice_secure(uuid,uuid)'::regprocedure, 'EXECUTE'
  ) OR has_function_privilege(
    'anon', 'public.rpc_create_supplier_transaction(uuid,uuid,uuid,uuid,character varying,date,numeric,text,jsonb,uuid)'::regprocedure,
    'EXECUTE'
  ) THEN
    RAISE EXCEPTION 'Anonymous users must not execute financial RPCs';
  END IF;

  IF has_function_privilege(
    'authenticated', 'public.rpc_approve_sales_invoice(uuid,uuid)'::regprocedure, 'EXECUTE'
  ) OR has_function_privilege(
    'authenticated', 'public.rpc_create_supplier_transaction_core(uuid,uuid,uuid,uuid,character varying,date,numeric,text,jsonb,uuid)'::regprocedure,
    'EXECUTE'
  ) THEN
    RAISE EXCEPTION 'Internal financial RPCs must not be directly executable';
  END IF;

  IF NOT has_function_privilege(
    'authenticated', 'public.rpc_approve_sales_invoice_secure(uuid,uuid)'::regprocedure, 'EXECUTE'
  ) OR NOT has_function_privilege(
    'authenticated', 'public.rpc_create_supplier_transaction(uuid,uuid,uuid,uuid,character varying,date,numeric,text,jsonb,uuid)'::regprocedure,
    'EXECUTE'
  ) THEN
    RAISE EXCEPTION 'Authorized financial RPC entry points are unavailable';
  END IF;

  IF has_function_privilege(
    'anon', 'public.get_next_document_number(uuid,character varying,character varying)'::regprocedure, 'EXECUTE'
  ) OR has_function_privilege(
    'anon', 'public.rpc_receive_goods_with_layers(uuid)'::regprocedure, 'EXECUTE'
  ) OR has_function_privilege(
    'anon', 'public.rpc_process_sales_return(uuid,date,text,character varying,uuid,uuid,jsonb)'::regprocedure, 'EXECUTE'
  ) OR has_function_privilege(
    'anon', 'public.rpc_create_delivery_order(uuid,uuid,uuid,text,character varying,text,jsonb)'::regprocedure, 'EXECUTE'
  ) OR has_function_privilege(
    'anon', 'public.rpc_update_delivery_status(uuid,character varying,text,text)'::regprocedure, 'EXECUTE'
  ) THEN
    RAISE EXCEPTION 'Anonymous users must not execute operational RPCs';
  END IF;

  IF has_function_privilege(
    'authenticated', 'public.rpc_receive_goods_with_layers_core(uuid)'::regprocedure, 'EXECUTE'
  ) OR has_function_privilege(
    'authenticated', 'public.rpc_process_sales_return_core(uuid,date,text,character varying,uuid,uuid,jsonb)'::regprocedure, 'EXECUTE'
  ) OR has_function_privilege(
    'authenticated', 'public.rpc_create_delivery_order_core(uuid,uuid,uuid,text,character varying,text,jsonb)'::regprocedure, 'EXECUTE'
  ) OR has_function_privilege(
    'authenticated', 'public.rpc_update_delivery_status_core(uuid,character varying,text,text)'::regprocedure, 'EXECUTE'
  ) THEN
    RAISE EXCEPTION 'Internal operational RPC cores must not be directly executable';
  END IF;

  IF NOT has_function_privilege(
    'authenticated', 'public.get_next_document_number(uuid,character varying,character varying)'::regprocedure, 'EXECUTE'
  ) OR NOT has_function_privilege(
    'authenticated', 'public.rpc_receive_goods_with_layers(uuid)'::regprocedure, 'EXECUTE'
  ) OR NOT has_function_privilege(
    'authenticated', 'public.rpc_process_sales_return(uuid,date,text,character varying,uuid,uuid,jsonb)'::regprocedure, 'EXECUTE'
  ) OR NOT has_function_privilege(
    'authenticated', 'public.rpc_create_delivery_order(uuid,uuid,uuid,text,character varying,text,jsonb)'::regprocedure, 'EXECUTE'
  ) OR NOT has_function_privilege(
    'authenticated', 'public.rpc_update_delivery_status(uuid,character varying,text,text)'::regprocedure, 'EXECUTE'
  ) THEN
    RAISE EXCEPTION 'Authorized operational RPC entry points are unavailable';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.proname = ANY(ARRAY[
        'get_next_document_number', 'prevent_financial_hard_delete',
        'prevent_financial_ledger_update', 'prevent_financial_truncate',
        'prevent_sales_invoice_fact_update', 'prevent_sales_invoice_line_fact_update',
        'rpc_create_delivery_order', 'rpc_process_sales_return',
        'rpc_receive_goods_with_layers', 'rpc_update_delivery_status'
      ])
      AND NOT COALESCE(p.proconfig, ARRAY[]::TEXT[]) @> ARRAY['search_path=public, pg_temp']
  ) THEN
    RAISE EXCEPTION 'Legacy functions must use a pinned search_path';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_proc p
    WHERE p.oid = 'public.get_next_document_number(uuid,character varying,character varying)'::regprocedure
      AND position('WHEN ''DEL'' THEN ''page_delivery_view''' IN p.prosrc) > 0
      AND position('WHEN ''DEL'' THEN ''DEL''' IN p.prosrc) > 0
  ) THEN
    RAISE EXCEPTION 'Delivery document numbering must be authorized and use the DEL prefix';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM pg_constraint fk
    JOIN pg_namespace n ON n.oid = fk.connamespace
    WHERE fk.contype = 'f'
      AND n.nspname = 'public'
      AND NOT EXISTS (
        SELECT 1
        FROM pg_index i
        WHERE i.indrelid = fk.conrelid
          AND i.indisvalid
          AND i.indisready
          AND i.indpred IS NULL
          AND i.indnkeyatts >= cardinality(fk.conkey)
          AND (
            SELECT array_agg(k.attnum::SMALLINT ORDER BY k.ordinality)
            FROM unnest(i.indkey::SMALLINT[]) WITH ORDINALITY AS k(attnum, ordinality)
            WHERE k.ordinality <= cardinality(fk.conkey)
          ) = fk.conkey
      )
  ) THEN
    RAISE EXCEPTION 'Public foreign keys must have a covering index';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'sales_invoice_lines'
      AND policyname = 'rbac_select_sales_invoice_lines'
      AND qual LIKE '%sales_cancel%'
  ) THEN
    RAISE EXCEPTION 'Return-authorized users must be able to read invoice lines';
  END IF;
END;
$$;