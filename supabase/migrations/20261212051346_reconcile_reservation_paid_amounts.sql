-- Reconcile existing reservation paid amounts from approved receipt vouchers.
-- This prevents the old double-count path from carrying duplicate deposit totals.

WITH approved_reservation_payments AS (
  SELECT
    reservation_id,
    SUM(amount)::NUMERIC(15,2) AS approved_paid_amount
  FROM public.receipts
  WHERE reservation_id IS NOT NULL
    AND verification_status = 'APPROVED'
  GROUP BY reservation_id
)
UPDATE public.reservations AS reservation
SET
  paid_amount = payments.approved_paid_amount,
  updated_at = now()
FROM approved_reservation_payments AS payments
WHERE reservation.id = payments.reservation_id;
