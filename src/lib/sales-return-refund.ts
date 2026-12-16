export interface SalesReturnRefundSource {
  enteredQuantity: number;
  returnedQuantity: number;
  netAmount: number;
  vatAmount: number;
}

export function calculateSalesReturnRefund(source: SalesReturnRefundSource) {
  if (
    !Number.isFinite(source.enteredQuantity) ||
    source.enteredQuantity <= 0 ||
    !Number.isFinite(source.returnedQuantity) ||
    source.returnedQuantity <= 0
  ) {
    return { netAmount: 0, vatAmount: 0, grossAmount: 0 };
  }

  const ratio = source.returnedQuantity / source.enteredQuantity;
  const netAmount = Number((source.netAmount * ratio).toFixed(2));
  const vatAmount = Number((source.vatAmount * ratio).toFixed(2));

  return {
    netAmount,
    vatAmount,
    grossAmount: Number((netAmount + vatAmount).toFixed(2)),
  };
}
