"use client";

import { useEffect } from "react";
import { createClient } from "@/lib/supabase/client";
import { ERP_REALTIME_EVENT } from "@/lib/supabase/realtime";

const realtimeTables = [
  "organizations",
  "branches",
  "profiles",
  "roles",
  "permissions",
  "role_permissions",
  "user_roles",
  "user_warehouse_access",
  "warehouses",
  "product_categories",
  "brands",
  "units",
  "products",
  "product_unit_conversions",
  "product_price_history",
  "goods_receipts",
  "goods_receipt_lines",
  "goods_receipt_expenses",
  "inventory_cost_layers",
  "stock_movements",
  "audit_logs",
  "document_sequences",
  "import_jobs",
  "customers",
  "sales_invoices",
  "sales_invoice_lines",
  "cost_allocations",
  "sales_returns",
  "sales_return_lines",
  "suppliers",
  "purchase_orders",
  "purchase_order_lines",
  "cashboxes",
  "cash_movements",
  "receipts",
  "receipt_allocations",
  "payments",
  "expenses",
  "vehicles",
  "drivers",
  "delivery_orders",
  "delivery_order_lines",
  "reservations",
  "reservation_lines",
  "payment_methods",
  "receipt_payment_splits",
  "supplier_transactions",
  "supplier_transaction_lines",
  "quotations",
  "inventory_snapshots",
] as const;

export function RealtimeProvider({ children }: { children: React.ReactNode }) {
  useEffect(() => {
    const supabase = createClient();
    let channel = supabase.channel("erp-database-changes");

    for (const table of realtimeTables) {
      channel = channel.on(
        "postgres_changes",
        { event: "*", schema: "public", table },
        (payload) => {
          window.dispatchEvent(
            new CustomEvent(ERP_REALTIME_EVENT, {
              detail: { table: payload.table, eventType: payload.eventType },
            })
          );
        }
      );
    }

    channel.subscribe();
    return () => {
      void supabase.removeChannel(channel);
    };
  }, []);

  return children;
}