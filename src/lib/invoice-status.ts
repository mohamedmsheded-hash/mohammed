export function isFinalizedInvoiceStatus(status: string): boolean {
  return status === "APPROVED" || status === "COMPLETED";
}