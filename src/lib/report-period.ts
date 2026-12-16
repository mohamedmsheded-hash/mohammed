export function calculatePeriodClosing(opening: number, inbound: number, outbound: number): number {
  return Number((opening + inbound - outbound).toFixed(3));
}

export function isExcludedPeriodMovement(sourceDocType: string): boolean {
  if (["LOAD_TEST", "SALES_RETURN_VOID", "STOCK_RECONCILIATION", "STOCK_RECONCILIATION_REVERSAL"].includes(sourceDocType)) {
    return true;
  }
  if (["SALES_RETURN", "SALES_RETURN_CORRECTION"].includes(sourceDocType)) {
    return true;
  }
  return false;
}
