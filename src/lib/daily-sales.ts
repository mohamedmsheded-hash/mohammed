export interface DailySalesInvoice {
  invoice_date: string;
  status: string;
  total_amount: number | string | null;
}

export interface DailySalesReturn {
  return_date: string;
  original_invoice_date?: string | null;
  total_refund_amount: number | string | null;
  status?: string | null;
}

export interface DailySalesSummary {
  invoiceCount: number;
  grossSalesTotal: number;
  returnsTotal: number;
  netSalesTotal: number;
}

export function toLocalDateString(date: Date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function aggregateDailyNetSales(
  invoices: DailySalesInvoice[],
  returns: DailySalesReturn[]
): Map<string, DailySalesSummary> {
  const dailySales = new Map<string, DailySalesSummary>();
  const ensure = (date: string) => {
    let summary = dailySales.get(date);
    if (!summary) {
      summary = { invoiceCount: 0, grossSalesTotal: 0, returnsTotal: 0, netSalesTotal: 0 };
      dailySales.set(date, summary);
    }
    return summary;
  };

  invoices.forEach((invoice) => {
    if (invoice.status !== "APPROVED") return;
    const summary = ensure(invoice.invoice_date);
    summary.invoiceCount += 1;
    summary.grossSalesTotal += Number(invoice.total_amount || 0);
  });

  returns.forEach((salesReturn) => {
    if (salesReturn.status === "VOIDED") return;
    const attributionDate = salesReturn.original_invoice_date || salesReturn.return_date;
    const summary = ensure(attributionDate);
    summary.returnsTotal += Number(salesReturn.total_refund_amount || 0);
  });

  dailySales.forEach((summary) => {
    summary.netSalesTotal = summary.grossSalesTotal - summary.returnsTotal;
  });

  return dailySales;
}