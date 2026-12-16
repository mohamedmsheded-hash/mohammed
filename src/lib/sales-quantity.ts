export function quantityFitsUnitPrecision(quantity: number, decimalPlaces: number): boolean {
  if (
    !Number.isFinite(quantity) ||
    !Number.isInteger(decimalPlaces) ||
    decimalPlaces < 0 ||
    decimalPlaces > 4
  ) {
    return false;
  }

  const scale = 10 ** decimalPlaces;
  return Math.abs(quantity * scale - Math.round(quantity * scale)) < 1e-8;
}

export function remainingReturnableQuantity(originalQuantity: number, returnedQuantity: number): number {
  return Math.max(0, Number(originalQuantity || 0) - Number(returnedQuantity || 0));
}

export function capReturnQuantity(quantity: number, remainingQuantity: number): number {
  return Math.min(Math.max(0, Number(quantity || 0)), Math.max(0, Number(remainingQuantity || 0)));
}

export function filterFullyReturnedInvoices<T extends { lines: Array<{ remaining_quantity: number }> }>(invoices: T[]): T[] {
  return invoices.filter((invoice) => invoice.lines.some((line) => line.remaining_quantity > 0));
}