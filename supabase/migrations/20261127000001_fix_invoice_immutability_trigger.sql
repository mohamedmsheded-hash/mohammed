-- Allow remaining_balance (generated from total_amount - paid_amount) and DRAFT -> APPROVED transitions
CREATE OR REPLACE FUNCTION public.prevent_sales_invoice_fact_update()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF OLD.status = 'DRAFT' AND NEW.status IN ('DRAFT', 'APPROVED', 'CANCELLED') THEN
    RETURN NEW;
  END IF;

  IF (to_jsonb(NEW) - ARRAY[
        'status', 'paid_amount', 'remaining_balance', 'approved_by', 'approved_at', 'updated_at',
        'last_edited_by', 'last_edited_at', 'edit_reason', 'cancel_reason',
        'cancelled_by', 'cancelled_at'
      ]::TEXT[])
     IS DISTINCT FROM
     (to_jsonb(OLD) - ARRAY[
        'status', 'paid_amount', 'remaining_balance', 'approved_by', 'approved_at', 'updated_at',
        'last_edited_by', 'last_edited_at', 'edit_reason', 'cancel_reason',
        'cancelled_by', 'cancelled_at'
      ]::TEXT[]) THEN
    RAISE EXCEPTION 'Invoice facts are immutable; cancel the invoice and create a replacement instead'
      USING ERRCODE = '55000';
  END IF;

  RETURN NEW;
END;
$$;
