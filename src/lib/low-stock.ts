export interface LowStockInput {
  products: Array<{ id: string; name_ar: string; default_warehouse_id?: string | null; min_reorder_qty?: number | string | null; unit?: { name_ar?: string | null } | Array<{ name_ar?: string | null }> | null }>;
  warehouses: Array<{ id: string; branch_id?: string | null; is_active?: boolean; is_scrap_yard?: boolean | null }>;
  balances: Array<{ warehouse_id: string; product_id: string; balance: number | string | null }>;
  reservations: Array<{
    warehouse_id?: string | null;
    reservation_lines?: Array<{ product_id: string; base_quantity?: number | string | null; fulfilled_base_qty?: number | string | null }>;
  }>;
  branchId?: string | null;
  warehouseId?: string | null;
  scopedToWarehouse?: boolean;
}

export interface LowStockAlertItem {
  id: string;
  name_ar: string;
  min_reorder_qty: number;
  qty: number;
  unit?: { name_ar?: string | null } | null;
}

/**
 * Single source of truth for reorder-level alerts shared between Dashboard and Inventory.
 */
export function computeLowStockAlerts({
  products,
  warehouses,
  balances,
  reservations,
  branchId,
  warehouseId,
  scopedToWarehouse = false,
}: LowStockInput): LowStockAlertItem[] {
  const hasBranchAssignments = warehouses.some((w) => Boolean(w.branch_id));
  const branchScopedWarehouses =
    branchId && hasBranchAssignments
      ? warehouses.filter((w) => w.branch_id === branchId)
      : warehouses;

  const activeNonScrapIds = new Set(
    branchScopedWarehouses
      .filter((w) => w.is_active !== false && !w.is_scrap_yard && (!warehouseId || warehouseId === "ALL" || w.id === warehouseId))
      .map((w) => w.id)
  );

  const stockByProd = new Map<string, number>();
  balances.forEach((b) => {
    if (!activeNonScrapIds.has(b.warehouse_id)) return;
    stockByProd.set(b.product_id, (stockByProd.get(b.product_id) || 0) + Number(b.balance || 0));
  });

  const reservedByProd = new Map<string, number>();
  reservations.forEach((r) => {
    if (r.warehouse_id && !activeNonScrapIds.has(r.warehouse_id)) return;
    (r.reservation_lines || []).forEach((rl) => {
      const rem = Math.max(0, Number(rl.base_quantity || 0) - Number(rl.fulfilled_base_qty || 0));
      reservedByProd.set(rl.product_id, (reservedByProd.get(rl.product_id) || 0) + rem);
    });
  });

  const isSingleOrScoped = scopedToWarehouse || Boolean(warehouseId && warehouseId !== "ALL");

  return products
    .filter((p) => {
      if (!isSingleOrScoped) return true;
      return (
        stockByProd.has(p.id) ||
        reservedByProd.has(p.id) ||
        Boolean(p.default_warehouse_id && activeNonScrapIds.has(p.default_warehouse_id))
      );
    })
    .map((p) => ({
      id: p.id,
      name_ar: p.name_ar,
      min_reorder_qty: Number(p.min_reorder_qty || 0),
      qty: Number(((stockByProd.get(p.id) || 0) - (reservedByProd.get(p.id) || 0)).toFixed(3)),
      unit: Array.isArray(p.unit) ? p.unit[0] || null : p.unit || null,
    }))
    .filter((p) => p.min_reorder_qty > 0 && p.qty <= p.min_reorder_qty);
}
