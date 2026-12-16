export function getReservationInsertPaidAmount(): number {
  return 0;
}

export function getReservationInvoicePaidAmount(
  sourceReservationId: string | null | undefined,
  requestedPaidAmount: number
): number {
  if (sourceReservationId) return 0;
  return Math.max(0, Number(requestedPaidAmount || 0));
}
