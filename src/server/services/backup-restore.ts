export const RESTORE_TABLE_NAMES = [
  "units",
  "branches",
  "warehouses",
  "product_categories",
  "brands",
  "customers",
  "suppliers",
  "cashboxes",
  "products",
  "product_unit_conversions",
  "product_price_history",
  "payment_methods",
  "vehicles",
  "drivers",
  "purchase_orders",
  "purchase_order_lines",
  "goods_receipts",
  "goods_receipt_lines",
  "goods_receipt_expenses",
  "supplier_transactions",
  "supplier_transaction_lines",
  "inventory_cost_layers",
  "sales_invoices",
  "sales_invoice_lines",
  "cost_allocations",
  "reservations",
  "reservation_lines",
  "sales_returns",
  "sales_return_lines",
  "receipts",
  "receipt_allocations",
  "receipt_payment_splits",
  "payments",
  "expenses",
  "delivery_orders",
  "delivery_order_lines",
  "stock_movements",
  "cash_movements",
  "document_sequences",
  "audit_logs",
  "import_jobs",
  "quotations",
  "inventory_snapshots",
] as const;

export type RestoreTableName = (typeof RESTORE_TABLE_NAMES)[number];
export type BackupRow = Record<string, unknown>;

export interface RestoreBatch {
  table: RestoreTableName;
  rows: BackupRow[];
}

interface NestedSource {
  key: string;
  table: RestoreTableName;
  children?: NestedSource[];
}

interface TopLevelSource extends NestedSource {
  backupKey: string;
}

const generatedColumns: Partial<Record<RestoreTableName, string[]>> = {
  goods_receipt_lines: ["total_landed_unit_cost"],
  reservations: ["remaining_amount"],
  sales_invoices: ["remaining_balance"],
  sales_invoice_lines: ["historical_profit"],
};

const sourceDefinitions: TopLevelSource[] = [
  { backupKey: "units", key: "units", table: "units" },
  { backupKey: "branches", key: "branches", table: "branches" },
  { backupKey: "warehouses", key: "warehouses", table: "warehouses" },
  { backupKey: "product_categories", key: "product_categories", table: "product_categories" },
  { backupKey: "brands", key: "brands", table: "brands" },
  { backupKey: "customers", key: "customers", table: "customers" },
  { backupKey: "suppliers", key: "suppliers", table: "suppliers" },
  { backupKey: "cashboxes", key: "cashboxes", table: "cashboxes" },
  {
    backupKey: "products",
    key: "products",
    table: "products",
    children: [
      { key: "product_unit_conversions", table: "product_unit_conversions" },
      { key: "product_price_history", table: "product_price_history" },
    ],
  },
  { backupKey: "payment_methods", key: "payment_methods", table: "payment_methods" },
  { backupKey: "vehicles", key: "vehicles", table: "vehicles" },
  { backupKey: "drivers", key: "drivers", table: "drivers" },
  {
    backupKey: "purchase_orders",
    key: "purchase_orders",
    table: "purchase_orders",
    children: [{ key: "purchase_order_lines", table: "purchase_order_lines" }],
  },
  {
    backupKey: "goods_receipts",
    key: "goods_receipts",
    table: "goods_receipts",
    children: [
      { key: "goods_receipt_lines", table: "goods_receipt_lines" },
      { key: "goods_receipt_expenses", table: "goods_receipt_expenses" },
    ],
  },
  {
    backupKey: "supplier_transactions",
    key: "supplier_transactions",
    table: "supplier_transactions",
    children: [{ key: "supplier_transaction_lines", table: "supplier_transaction_lines" }],
  },
  { backupKey: "inventory_cost_layers", key: "inventory_cost_layers", table: "inventory_cost_layers" },
  {
    backupKey: "sales_invoices",
    key: "sales_invoices",
    table: "sales_invoices",
    children: [{
      key: "sales_invoice_lines",
      table: "sales_invoice_lines",
      children: [{ key: "cost_allocations", table: "cost_allocations" }],
    }],
  },
  {
    backupKey: "reservations",
    key: "reservations",
    table: "reservations",
    children: [{ key: "reservation_lines", table: "reservation_lines" }],
  },
  {
    backupKey: "sales_returns",
    key: "sales_returns",
    table: "sales_returns",
    children: [{ key: "sales_return_lines", table: "sales_return_lines" }],
  },
  {
    backupKey: "receipts",
    key: "receipts",
    table: "receipts",
    children: [
      { key: "receipt_allocations", table: "receipt_allocations" },
      { key: "receipt_payment_splits", table: "receipt_payment_splits" },
    ],
  },
  { backupKey: "payments", key: "payments", table: "payments" },
  { backupKey: "expenses", key: "expenses", table: "expenses" },
  {
    backupKey: "delivery_orders",
    key: "delivery_orders",
    table: "delivery_orders",
    children: [{ key: "delivery_order_lines", table: "delivery_order_lines" }],
  },
  { backupKey: "stock_movements", key: "stock_movements", table: "stock_movements" },
  { backupKey: "cash_movements", key: "cash_movements", table: "cash_movements" },
  { backupKey: "document_sequences", key: "document_sequences", table: "document_sequences" },
  { backupKey: "audit_logs", key: "audit_logs", table: "audit_logs" },
  { backupKey: "import_jobs", key: "import_jobs", table: "import_jobs" },
  { backupKey: "quotations", key: "quotations", table: "quotations" },
  { backupKey: "inventory_snapshots", key: "inventory_snapshots", table: "inventory_snapshots" },
];

const restoreOrder: RestoreTableName[] = [
  "units", "branches", "warehouses", "product_categories", "brands", "customers", "suppliers",
  "cashboxes", "products", "product_unit_conversions", "product_price_history", "payment_methods",
  "vehicles", "drivers", "purchase_orders", "purchase_order_lines", "goods_receipts",
  "goods_receipt_lines", "goods_receipt_expenses", "supplier_transactions", "supplier_transaction_lines",
  "inventory_cost_layers", "sales_invoices", "sales_invoice_lines", "cost_allocations", "reservations",
  "reservation_lines", "sales_returns", "sales_return_lines", "receipts", "receipt_allocations",
  "receipt_payment_splits", "payments", "expenses", "delivery_orders",
  "delivery_order_lines", "stock_movements", "cash_movements", "document_sequences", "audit_logs",
  "import_jobs", "quotations", "inventory_snapshots",
];

function isRecord(value: unknown): value is BackupRow {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function records(value: unknown, label: string): BackupRow[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value) || !value.every(isRecord)) {
    throw new Error(`بيانات النسخة غير صالحة في ${label}`);
  }
  return value;
}

export function stripGeneratedColumns(table: RestoreTableName, row: BackupRow): BackupRow {
  const cleanRow = { ...row };
  for (const column of generatedColumns[table] || []) delete cleanRow[column];
  return cleanRow;
}

export function buildRestorePlan(backup: unknown): { organizationId: string; batches: RestoreBatch[] } {
  if (isRecord(backup) && isRecord(backup.backup)) backup = backup.backup;
  if (!isRecord(backup) || !isRecord(backup.organization) || !isRecord(backup.data)) {
    throw new Error("ملف النسخة الاحتياطية لا يطابق صيغة النظام");
  }

  const organizationId = backup.organization.id;
  if (typeof organizationId !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(organizationId)) {
    throw new Error("معرّف الشركة في النسخة غير صالح");
  }

  const tableRows = new Map<RestoreTableName, BackupRow[]>();
  const collect = (sourceRows: BackupRow[], source: NestedSource, requiresOrganizationId: boolean) => {
    const cleanRows: BackupRow[] = [];
    for (const row of sourceRows) {
      if (row.organization_id !== undefined && row.organization_id !== organizationId) {
        throw new Error("تحتوي النسخة على سجلات لا تخص الشركة المحددة");
      }
      const cleanRow = { ...row };
      for (const child of source.children || []) {
        const childRows = records(row[child.key], child.key);
        delete cleanRow[child.key];
        if (childRows.length) collect(childRows, child, false);
      }
      if (requiresOrganizationId && row.organization_id === undefined) {
        throw new Error("تحتوي النسخة على سجل رئيسي لا يخص الشركة المحددة");
      }
      cleanRows.push(stripGeneratedColumns(source.table, cleanRow));
    }
    tableRows.set(source.table, [...(tableRows.get(source.table) || []), ...cleanRows]);
  };

  for (const source of sourceDefinitions) {
    const sourceRows = records(backup.data[source.backupKey], source.backupKey);
    if (sourceRows.length) collect(sourceRows, source, source.table !== "units");
  }

  const batches = restoreOrder.flatMap((table) => {
    const rows = tableRows.get(table) || [];
    return rows.length ? [{ table, rows }] : [];
  });

  return { organizationId, batches };
}