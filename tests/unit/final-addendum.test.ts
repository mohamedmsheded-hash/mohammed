import { describe, expect, it } from "vitest";
import { resolveCompanyIdentity } from "@/lib/company-identity";
import { normalizeWarehouseNameKey } from "@/lib/arabic";
import { computeLowStockAlerts } from "@/lib/low-stock";
import { validateDocumentDate } from "@/lib/validation";

describe("Final addendum fixes", () => {
  it("reads company identity strictly from settings with no literal fallback", () => {
    const empty = resolveCompanyIdentity({
      name_ar: "",
      tax_number: null,
      commercial_reg: null,
      settings: {},
    });
    expect(empty).toEqual({
      name: "",
      address: "",
      phone: "",
      whatsapp: "",
      commercialReg: "",
      taxNumber: "",
      metaLine: "",
    });

    const partial = resolveCompanyIdentity({
      name_ar: "شركة النور لمواد البناء",
      tax_number: "",
      commercial_reg: null,
      settings: {
        address: "القاهرة الجديدة",
        hotline: "01099998888",
        whatsapp: "01099998888",
      },
    });
    expect(partial.name).toBe("شركة النور لمواد البناء");
    expect(partial.commercialReg).toBe("");
    expect(partial.taxNumber).toBe("");
    expect(partial.metaLine).toBe("القاهرة الجديدة | ت: 01099998888");
    expect(partial.metaLine).not.toContain("109823");
    expect(partial.metaLine).not.toContain("0233445566");
  });

  it("matches duplicate warehouse names regardless of word order", () => {
    const a = normalizeWarehouseNameKey("مخزن الأدوات الصحية والسيراميك");
    const b = normalizeWarehouseNameKey("مخزن السيراميك والأدوات الصحية");
    const c = normalizeWarehouseNameKey("مخزن الأسمنت والجبس");
    expect(a).toBe(b);
    expect(a).not.toBe(c);
  });

  it("scopes low-stock alerts to assigned warehouses for single-warehouse storekeepers", () => {
    const alerts = computeLowStockAlerts({
      products: [
        { id: "p-cem", name_ar: "أسمنت السويس", default_warehouse_id: "wh-cem", min_reorder_qty: 50 },
        { id: "p-steel", name_ar: "حديد عز", default_warehouse_id: "wh-steel", min_reorder_qty: 10 },
      ],
      warehouses: [
        { id: "wh-cem", branch_id: "b1", is_active: true, is_scrap_yard: false },
      ],
      balances: [
        { warehouse_id: "wh-cem", product_id: "p-cem", balance: 20 },
      ],
      reservations: [],
      branchId: "b1",
      warehouseId: "ALL",
      scopedToWarehouse: true,
    });
    expect(alerts.map((a) => a.id)).toEqual(["p-cem"]);
  });

  it("refuses goods receipt dates before series year or in the future", () => {
    expect(validateDocumentDate("2025-12-27", { seriesYear: 2026, todayStr: "2026-12-26", label: "تاريخ الاستلام" })).toContain("2026");
    expect(validateDocumentDate("2026-12-27", { seriesYear: 2026, todayStr: "2026-12-26", label: "تاريخ الاستلام" })).toContain("المستقبل");
    expect(validateDocumentDate("2026-12-26", { seriesYear: 2026, todayStr: "2026-12-26", label: "تاريخ الاستلام" })).toBeNull();
  });
});
