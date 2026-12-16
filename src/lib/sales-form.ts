export interface SalesFormCompletenessLine {
  productId: string;
  quantity: number;
  unitPrice: number;
  availableQuantity: number;
}

export interface SalesFormCompletenessInput {
  customerId: string;
  warehouseId: string;
  paymentType: "CASH" | "CREDIT" | "SPLIT";
  paymentMethodId: string;
  lines: SalesFormCompletenessLine[];
  quantityPrecisionValid: boolean;
}

export function hasSalesLineForTotals(lines: Pick<SalesFormCompletenessLine, "productId" | "quantity">[]): boolean {
  return lines.some((line) => Boolean(line.productId) && Number.isFinite(line.quantity) && line.quantity > 0);
}

export function isSalesFormComplete(input: SalesFormCompletenessInput): boolean {
  if (
    !input.customerId ||
    !input.warehouseId ||
    !input.quantityPrecisionValid ||
    input.lines.length === 0 ||
    (input.paymentType !== "CREDIT" && !input.paymentMethodId)
  ) {
    return false;
  }

  return input.lines.every((line) =>
    Boolean(line.productId) &&
    Number.isFinite(line.quantity) &&
    line.quantity > 0 &&
    Number.isFinite(line.unitPrice) &&
    line.unitPrice >= 0 &&
    Number.isFinite(line.availableQuantity) &&
    line.availableQuantity >= line.quantity
  );
}
