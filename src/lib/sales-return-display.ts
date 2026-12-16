export function formatBaseUnitReturnQuantity(
  enteredQuantity: number,
  conversionFactor: number,
  enteredUnitName: string,
  baseUnitName: string
): string {
  const entered = Number.isFinite(enteredQuantity) ? enteredQuantity : 0;
  const factor = Number.isFinite(conversionFactor) && conversionFactor > 0 ? conversionFactor : 1;
  const base = entered * factor;
  const format = (value: number) => new Intl.NumberFormat("ar-EG-u-nu-latn", { minimumFractionDigits: 3, maximumFractionDigits: 3 }).format(value);
  return `${format(entered)} ${enteredUnitName} (${format(base)} ${baseUnitName})`;
}
