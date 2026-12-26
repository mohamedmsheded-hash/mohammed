export function isFinalizedInvoiceStatus(status: string): boolean {
  return status === "APPROVED" || status === "COMPLETED";
}

export interface InvoiceReturnSummaryInput {
  status?: string | null;
  total_amount?: number | string | null;
  paid_amount?: number | string | null;
  salesReturns?: Array<{
    status?: string | null;
    refund_method?: string | null;
    total_refund_amount?: number | string | null;
    debt_reduction_amount?: number | string | null;
    credit_added_amount?: number | string | null;
  }>;
}

export interface InvoiceReturnSummary {
  originalTotal: number;
  paidAmount: number;
  totalReturnedAmount: number;
  totalDebtReducedByReturns: number;
  totalCreditAddedByReturns: number;
  creditReturnedAmount: number;
  cashReturnedAmount: number;
  netTotalAfterReturns: number;
  netRemainingDue: number;
}

function roundMoney(val: number): number {
  if (!Number.isFinite(val)) return 0;
  return Number(val.toFixed(2));
}

/**
 * Single source of truth for invoice balance after returns and payments.
 * Always computes remaining explicitly: max(0, (originalTotal - totalReturned) - paid),
 * never falling back to originalTotal when net after returns is 0.
 */
export function computeInvoiceReturnSummary(input: InvoiceReturnSummaryInput): InvoiceReturnSummary {
  const originalTotal = roundMoney(Math.max(0, Number(input.total_amount ?? 0)));
  const paidAmount = roundMoney(Math.max(0, Number(input.paid_amount ?? 0)));
  const activeReturns = (input.salesReturns || []).filter((sr) => sr?.status !== "VOIDED");

  let totalReturnedAmount = 0;
  let totalDebtReducedByReturns = 0;
  let totalCreditAddedByReturns = 0;
  let creditReturnedAmount = 0;
  let cashReturnedAmount = 0;

  for (const sr of activeReturns) {
    const refund = roundMoney(Math.max(0, Number(sr.total_refund_amount ?? 0)));
    const debtRed = roundMoney(Math.max(0, Number(sr.debt_reduction_amount ?? 0)));
    const creditAdd = roundMoney(Math.max(0, Number(sr.credit_added_amount ?? 0)));
    totalReturnedAmount += refund;
    if (sr.refund_method === "CREDIT") {
      creditReturnedAmount += refund;
      // Legacy returns created before debt_reduction_amount existed stored 0 in both columns.
      if (debtRed === 0 && creditAdd === 0 && refund > 0) {
        totalDebtReducedByReturns += refund;
      } else {
        totalDebtReducedByReturns += debtRed;
        totalCreditAddedByReturns += creditAdd;
      }
    } else if (sr.refund_method === "CASH") {
      cashReturnedAmount += refund;
    } else {
      totalDebtReducedByReturns += debtRed;
      totalCreditAddedByReturns += creditAdd;
    }
  }

  totalReturnedAmount = roundMoney(totalReturnedAmount);
  totalDebtReducedByReturns = roundMoney(totalDebtReducedByReturns);
  totalCreditAddedByReturns = roundMoney(totalCreditAddedByReturns);
  creditReturnedAmount = roundMoney(creditReturnedAmount);
  cashReturnedAmount = roundMoney(cashReturnedAmount);

  const netTotalAfterReturns = roundMoney(Math.max(0, originalTotal - totalReturnedAmount));
  const netRemainingDue =
    input.status === "CANCELLED"
      ? 0
      : roundMoney(Math.max(0, netTotalAfterReturns - paidAmount));

  return {
    originalTotal,
    paidAmount,
    totalReturnedAmount,
    totalDebtReducedByReturns,
    totalCreditAddedByReturns,
    creditReturnedAmount,
    cashReturnedAmount,
    netTotalAfterReturns,
    netRemainingDue,
  };
}
