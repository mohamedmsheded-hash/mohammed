-- Round 23: sales-return stock movements must use each movement's source type correctly.
-- Corrections are delta rows that already represent base units; they must not be converted again.

CREATE OR REPLACE FUNCTION public.trg_convert_sales_return_movement()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_factor NUMERIC(18,6);
BEGIN
  IF NEW.movement_type = 'SALES_RETURN'::movement_type_enum
     AND NEW.source_doc_type = 'SALES_RETURN' THEN
    SELECT sil.conversion_factor INTO v_factor
    FROM public.sales_return_lines srl
    JOIN public.sales_invoice_lines sil ON sil.id = srl.original_line_id
    WHERE srl.sales_return_id = NEW.source_doc_id
      AND srl.product_id = NEW.product_id
    LIMIT 1;

    IF v_factor IS NULL OR v_factor <= 0 THEN
      RAISE EXCEPTION 'لا يوجد معامل تحويل ساري لبند مرتجع المبيعات';
    END IF;

    NEW.quantity := round(NEW.quantity * v_factor, 3);
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_convert_sales_return_movement ON public.stock_movements;
CREATE TRIGGER trg_convert_sales_return_movement
BEFORE INSERT ON public.stock_movements
FOR EACH ROW EXECUTE FUNCTION public.trg_convert_sales_return_movement();
