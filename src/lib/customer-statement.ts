export interface CustomerStatementEntry {
  date: string;
  doc_type: "INVOICE" | "RECEIPT" | "RETURN" | "OPENING";
  doc_number: string;
  sub_customer_id?: string | null;
  sub_customer_name?: string | null;
  description?: string;
  debit: number;
  credit: number;
}

export interface CustomerStatementRow extends CustomerStatementEntry {
  balance: number;
}

export interface CustomerBalanceSplit {
  debtorAmount: number;
  creditAdvanceAmount: number;
  statusLabel: string;
}

export function splitCustomerBalance(
  balance: number | string | null | undefined,
  creditBalance: number | string | null | undefined = 0
): CustomerBalanceSplit {
  const numeric = Number(balance || 0);
  const explicitCredit = Math.max(0, Number(creditBalance || 0));
  const negativeBalanceCredit = numeric < 0 ? Math.abs(numeric) : 0;
  const creditAdvanceAmount = Number((explicitCredit + negativeBalanceCredit).toFixed(2));
  const debtorAmount = numeric > 0 ? Number(numeric.toFixed(2)) : 0;

  if (debtorAmount > 0 && creditAdvanceAmount > 0) {
    return {
      debtorAmount,
      creditAdvanceAmount,
      statusLabel: "مدين مع وجود رصيد دائن",
    };
  }
  if (creditAdvanceAmount > 0) {
    return {
      debtorAmount: 0,
      creditAdvanceAmount,
      statusLabel: "رصيد دائن / دفعة مقدمة",
    };
  }
  if (debtorAmount > 0) {
    return {
      debtorAmount,
      creditAdvanceAmount: 0,
      statusLabel: "مدين / مستحق عليه",
    };
  }
  return {
    debtorAmount: 0,
    creditAdvanceAmount: 0,
    statusLabel: "متوازن",
  };
}

export function projectCreditSettlementBalance(currentBalance: number, refundAmount: number): number {
  return Number(currentBalance || 0) - Number(refundAmount || 0);
}

export function buildCustomerStatementRows(
  entries: CustomerStatementEntry[],
  headerBalance: number
): CustomerStatementRow[] {
  const documentNet = entries.reduce((sum, entry) => sum + entry.debit - entry.credit, 0);
  let runningBalance = headerBalance - documentNet;
  const openingRow: CustomerStatementRow | null = runningBalance === 0
    ? null
    : {
        date: "",
        doc_type: "OPENING",
        doc_number: "رصيد افتتاحي",
        description: "رصيد افتتاحي",
        debit: runningBalance > 0 ? runningBalance : 0,
        credit: runningBalance < 0 ? -runningBalance : 0,
        balance: runningBalance,
      };

  const documentRows = entries.map((entry) => {
    runningBalance += entry.debit - entry.credit;
    return { ...entry, balance: runningBalance };
  });

  return openingRow ? [openingRow, ...documentRows] : documentRows;
}
