import * as XLSX from "xlsx";
import ExcelJS from "exceljs";
import { validateProductGuard } from "@/lib/product-guards";

export interface DryRunRowError {
  rowNumber: number;
  field: string;
  error: string;
  rawValue: any;
}

export interface DryRunResult<T = any> {
  totalRows: number;
  validCount: number;
  invalidCount: number;
  errors: DryRunRowError[];
  validRows: T[];
  ignoredColumns: string[];
  warnings: string[];
}

export class ExcelEngine {
  private static normalizeKey(value: string): string {
    return value
      .replace(/\([^)]*\)/g, "")
      .replace(/\*/g, "")
      .replace(/[_-]+/g, " ")
      .replace(/[أإآ]/g, "ا")
      .replace(/ة/g, "ه")
      .replace(/ى/g, "ي")
      .replace(/\s+/g, " ")
      .trim()
      .toLocaleLowerCase();
  }

  private static getField(row: Record<string, any>, aliases: string[]): { value: any; matchedKey?: string } {
    const fields = new Map(Object.entries(row).map(([key, value]) => [this.normalizeKey(key), { rawKey: key, value }]));
    for (const alias of aliases) {
      const entry = fields.get(this.normalizeKey(alias));
      if (entry && entry.value !== undefined && entry.value !== null && String(entry.value).trim() !== "") {
        return { value: entry.value, matchedKey: this.normalizeKey(entry.rawKey) };
      }
    }
    return { value: undefined };
  }

  static normalizeUnitCode(raw: string): string {
    const key = this.normalizeKey(raw);
    const map: Record<string, string> = {
      "ton": "TON",
      "tons": "TON",
      "طن": "TON",
      "bag": "BAG",
      "bags": "BAG",
      "sack": "BAG",
      "شيكاره": "BAG",
      "كيس": "BAG",
      "m3": "M3",
      "cbm": "M3",
      "م3": "M3",
      "م³": "M3",
      "متر مكعب": "M3",
      "kg": "KG",
      "كجم": "KG",
      "كيلو": "KG",
      "كيلوجرام": "KG",
      "piece": "PIECE",
      "pcs": "PIECE",
      "unit": "PIECE",
      "عدد": "PIECE",
      "قطعه": "PIECE",
      "thousand bricks": "THOUSAND_BRICKS",
      "1000 bricks": "THOUSAND_BRICKS",
      "brick 1000": "THOUSAND_BRICKS",
      "bricks 1000": "THOUSAND_BRICKS",
      "الف طوبه": "THOUSAND_BRICKS",
      "طوبه": "THOUSAND_BRICKS",
      "liter": "LITER",
      "litre": "LITER",
      "l": "LITER",
      "لتر": "LITER",
      "meter": "METER",
      "m": "METER",
      "متر": "METER",
      "متر طولي": "METER",
    };
    return map[key] || raw.toUpperCase().trim();
  }

  /**
   * Sanitizes values to prevent Excel / CSV Formula Injection (CWE-1236).
   * Prepend a single quote if string begins with '=', '+', '-', or '@'.
   */
  static sanitizeValue(val: any): any {
    if (typeof val === "string") {
      const trimmed = val.trim();
      if (/^[=+\-@]/.test(trimmed)) {
        return `'${trimmed}`;
      }
      return trimmed;
    }
    return val;
  }

  /**
   * Generates a pre-formatted Arabic Excel template with column instructions.
   */
  static async generateProductsTemplate(): Promise<Buffer> {
    const workbook = new ExcelJS.Workbook();
    workbook.creator = "شركة شديد";
    workbook.created = new Date();

    const sheet = workbook.addWorksheet("دليل الأصناف", {
      views: [{ rightToLeft: true }],
    });

    sheet.columns = [
      { header: "كود الصنف *", key: "code", width: 18 },
      { header: "الباركود", key: "barcode", width: 18 },
      { header: "اسم الصنف بالعربية *", key: "name_ar", width: 35 },
      { header: "التصنيف *", key: "category", width: 22 },
      { header: "وحدة الأساس (TON/BAG/M3/KG/THOUSAND_BRICKS/PIECE/LITER/METER) *", key: "base_unit", width: 34 },
      { header: "سعر البيع الحالي (ج.م) *", key: "price", width: 22 },
      { header: "تكلفة الاستبدال (ج.م)", key: "cost", width: 22 },
      { header: "حد إعادة الطلب", key: "reorder", width: 18 },
      { header: "قطر الحديد (مم)", key: "diameter", width: 18 },
      { header: "وزن الشيكارة (كجم)", key: "bag_weight", width: 18 },
      { header: "الرصيد الافتتاحي", key: "opening_qty", width: 18 },
      { header: "المخزن", key: "warehouse", width: 22 },
    ];

    // Style Header Row
    const headerRow = sheet.getRow(1);
    headerRow.font = { name: "Cairo", bold: true, color: { argb: "FFFFFFFF" }, size: 11 };
    headerRow.fill = {
      type: "pattern",
      pattern: "solid",
      fgColor: { argb: "FFE97825" }, // Brand orange
    };
    headerRow.alignment = { horizontal: "center", vertical: "middle" };

    // Sample Data Rows
    sheet.addRow({
      code: "PRD-CEM-SWD",
      barcode: "6221234560011",
      name_ar: "أسمنت السويدي مقاوم 42.5",
      category: "أسمنت ومواد رابطة",
      base_unit: "BAG",
      price: 145.0,
      cost: 138.0,
      reorder: 200,
      diameter: null,
      bag_weight: 50,
      opening_qty: 0,
      warehouse: "",
    });

    sheet.addRow({
      code: "PRD-STL-EZZ-10",
      barcode: "6221234560028",
      name_ar: "حديد تسليح عز 10 مم",
      category: "حديد تسليح",
      base_unit: "TON",
      price: 42500.0,
      cost: 41200.0,
      reorder: 15,
      diameter: 10,
      bag_weight: null,
      opening_qty: 0,
      warehouse: "",
    });

    const buffer = await workbook.xlsx.writeBuffer();
    return Buffer.from(buffer);
  }

  static async generateOpeningStockTemplate(): Promise<Buffer> {
    const workbook = new ExcelJS.Workbook();
    workbook.creator = "شركة شديد";
    workbook.created = new Date();
    const sheet = workbook.addWorksheet("الأرصدة الافتتاحية", { views: [{ rightToLeft: true }] });
    sheet.columns = [
      { header: "كود الصنف *", key: "code", width: 22 },
      { header: "المخزن *", key: "warehouse", width: 28 },
      { header: "الكمية الافتتاحية *", key: "opening_qty", width: 20 },
      { header: "تكلفة الوحدة (ج.م)", key: "unit_cost", width: 20 },
      { header: "السبب / ملاحظات", key: "reason", width: 28 },
    ];
    const headerRow = sheet.getRow(1);
    headerRow.font = { name: "Cairo", bold: true, color: { argb: "FFFFFFFF" }, size: 11 };
    headerRow.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF16A34A" } };
    headerRow.alignment = { horizontal: "center", vertical: "middle" };
    sheet.addRow({ code: "PRD-CEM-SWD", warehouse: "مخزن الأسمنت والجبس", opening_qty: 100, unit_cost: 155, reason: "رصيد افتتاحي أول المدة" });
    const buffer = await workbook.xlsx.writeBuffer();
    return Buffer.from(buffer);
  }

  static async generateCustomersTemplate(): Promise<Buffer> {
    const workbook = new ExcelJS.Workbook();
    workbook.creator = "شركة شديد";
    workbook.created = new Date();
    const sheet = workbook.addWorksheet("العملاء", { views: [{ rightToLeft: true }] });
    sheet.columns = [
      { header: "اسم العميل *", key: "name_ar", width: 32 },
      { header: "رقم الهاتف *", key: "phone", width: 20 },
      { header: "الرقم القومي", key: "national_id", width: 20 },
      { header: "الحد الائتماني", key: "credit_limit", width: 18 },
      { header: "فترة السماح (يوم)", key: "payment_terms_days", width: 18 },
      { header: "الرصيد الافتتاحي", key: "opening_balance", width: 18 },
    ];
    const headerRow = sheet.getRow(1);
    headerRow.font = { name: "Cairo", bold: true, color: { argb: "FFFFFFFF" }, size: 11 };
    headerRow.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF2563EB" } };
    headerRow.alignment = { horizontal: "center", vertical: "middle" };
    sheet.addRow({ name_ar: "شركة البناء الحديث", phone: "01001234567", national_id: "", credit_limit: 50000, payment_terms_days: 30, opening_balance: 0 });
    const buffer = await workbook.xlsx.writeBuffer();
    return Buffer.from(buffer);
  }

  /**
   * Performs a Dry Run simulation on products data without writing to database.
   */
  static validateProductsData(rows: any[]): DryRunResult {
    const errors: DryRunRowError[] = [];
    const validRows: any[] = [];
    const seenCodes = new Set<string>();
    const warnings: string[] = [];

    const aliasGroups = {
      code: ["كود الصنف", "الكود", "code", "product_code", "sku", "item_code"],
      barcode: ["الباركود", "باركود", "barcode", "ean"],
      name: ["اسم الصنف", "اسم الصنف بالعربية", "الصنف", "الاسم", "name", "name_ar", "product_name"],
      category: ["التصنيف", "الفئة", "القسم", "category", "category_name"],
      baseUnit: ["وحدة الأساس", "الوحدة", "وحدة القياس", "base_unit", "unit"],
      price: ["سعر البيع", "سعر البيع الحالي", "سعر القطاعي", "السعر", "price", "sale_price", "current_sale_price", "retail_price"],
      cost: ["تكلفة الاستبدال", "التكلفة", "سعر التكلفة", "تكلفة التوريد", "تكلفة الشراء", "cost", "replacement_cost", "purchase_cost", "unit_cost"],
      reorder: ["حد إعادة الطلب", "الحد الأدنى", "حد الطلب", "reorder", "min_reorder_qty", "min_stock"],
      diameter: ["قطر الحديد", "قطر الحديد مم", "القطر", "diameter", "steel_diameter_mm"],
      bagWeight: ["وزن الشيكارة", "وزن الشيكارة كجم", "bag_weight", "bag_weight_kg"],
      openingQty: ["الرصيد الافتتاحي", "رصيد بداية المدة", "الكمية الافتتاحية", "opening_balance", "opening_qty", "opening_stock"],
      warehouse: ["المخزن", "المستودع", "warehouse", "warehouse_name"],
    };

    const allKnownKeys = new Set(
      Object.values(aliasGroups).flat().map((alias) => this.normalizeKey(alias))
    );
    const rawHeaders = new Set<string>();
    rows.forEach((r) => {
      if (r && typeof r === "object") {
        Object.keys(r).forEach((k) => rawHeaders.add(k));
      }
    });
    const ignoredColumns = Array.from(rawHeaders).filter((header) => !allKnownKeys.has(this.normalizeKey(header)));

    let missingCostCount = 0;

    rows.forEach((row, index) => {
      const rowNum = index + 2;

      const code = this.sanitizeValue(this.getField(row, aliasGroups.code).value);
      const barcode = this.sanitizeValue(this.getField(row, aliasGroups.barcode).value);
      const name = this.sanitizeValue(this.getField(row, aliasGroups.name).value);
      const category = this.sanitizeValue(this.getField(row, aliasGroups.category).value);
      const rawUnit = String(this.getField(row, aliasGroups.baseUnit).value ?? "");
      const baseUnit = this.normalizeUnitCode(rawUnit);
      const rawPrice = this.getField(row, aliasGroups.price).value;
      const price = Number(rawPrice);
      const rawCost = this.getField(row, aliasGroups.cost).value;
      const cost = rawCost === undefined ? 0 : Number(rawCost);
      if (rawCost === undefined || cost === 0) missingCostCount += 1;
      const reorder = Number(this.getField(row, aliasGroups.reorder).value || 0);
      const diameterValue = this.getField(row, aliasGroups.diameter).value;
      const bagWeightValue = this.getField(row, aliasGroups.bagWeight).value;
      const diameter = diameterValue === undefined ? null : Number(diameterValue);
      const bagWeight = bagWeightValue === undefined ? null : Number(bagWeightValue);
      const openingQtyVal = this.getField(row, aliasGroups.openingQty).value;
      const openingQty = openingQtyVal === undefined ? 0 : Number(openingQtyVal);
      const warehouse = this.sanitizeValue(this.getField(row, aliasGroups.warehouse).value) || "";

      let hasRowError = false;

      if (!code) {
        errors.push({
          rowNumber: rowNum,
          field: "code",
          error: "كود الصنف مطلوب ولا يمكن أن يكون فارغاً",
          rawValue: code,
        });
        hasRowError = true;
      } else if (seenCodes.has(String(code).toUpperCase())) {
        errors.push({
          rowNumber: rowNum,
          field: "code",
          error: `كود الصنف مكرر داخل نفس الملف: ${code}`,
          rawValue: code,
        });
        hasRowError = true;
      } else {
        seenCodes.add(String(code).toUpperCase());
      }

      if (!name || String(name).length < 2) {
        errors.push({
          rowNumber: rowNum,
          field: "name_ar",
          error: "اسم الصنف بالعربية مطلوب ويجب ألا يقل عن حرفين",
          rawValue: name,
        });
        hasRowError = true;
      } else {
        const guardErr = validateProductGuard({
          name: String(name),
          code: code ? String(code) : null,
          barcode: barcode ? String(barcode) : null,
          prices: [Number.isFinite(price) ? price : null, Number.isFinite(cost) ? cost : null],
          enforceNoTestInProd: true,
        });
        if (guardErr) {
          errors.push({
            rowNumber: rowNum,
            field: "name_ar",
            error: guardErr,
            rawValue: name,
          });
          hasRowError = true;
        }
      }

      if (!category || String(category).length < 2) {
        errors.push({ rowNumber: rowNum, field: "category", error: "تصنيف الصنف مطلوب", rawValue: category });
        hasRowError = true;
      }

      const allowedUnits = ["TON", "BAG", "M3", "KG", "PIECE", "THOUSAND_BRICKS", "LITER", "METER"];
      if (!baseUnit || !allowedUnits.includes(baseUnit)) {
        errors.push({
          rowNumber: rowNum,
          field: "base_unit",
          error: `وحدة الأساس (${rawUnit || "-"}) غير معتمدة. الوحدات المسموحة: TON, BAG, M3, KG, PIECE, THOUSAND_BRICKS, LITER, METER (أو طن، شيكارة، متر مكعب، كجم، ألف طوبة، عدد، لتر، متر)`,
          rawValue: rawUnit,
        });
        hasRowError = true;
      }

      if (rawPrice === undefined || !Number.isFinite(price) || price < 0) {
        errors.push({
          rowNumber: rowNum,
          field: "price",
          error: "سعر البيع يجب أن يكون رقماً أكبر من أو يساوي الصفر",
          rawValue: rawPrice,
        });
        hasRowError = true;
      }

      if (!Number.isFinite(cost) || cost < 0 || !Number.isFinite(reorder) || reorder < 0 ||
          !Number.isFinite(openingQty) || openingQty < 0 ||
          (diameter !== null && (!Number.isFinite(diameter) || diameter < 0)) ||
          (bagWeight !== null && (!Number.isFinite(bagWeight) || bagWeight < 0))) {
        errors.push({ rowNumber: rowNum, field: "product_details", error: "التكلفة وحد إعادة الطلب والأوزان والرصيد يجب أن تكون أرقاماً غير سالبة", rawValue: rawCost });
        hasRowError = true;
      }

      if (openingQty > 0 && !warehouse) {
        errors.push({
          rowNumber: rowNum,
          field: "warehouse",
          error: "عند إدخال رصيد افتتاحي (> 0) يجب تحديد اسم المخزن في عمود «المخزن».",
          rawValue: openingQty,
        });
        hasRowError = true;
      }

      if (!hasRowError) {
        validRows.push({
          code: String(code),
          barcode: barcode ? String(barcode) : null,
          name_ar: String(name),
          category: String(category),
          base_unit: baseUnit,
          current_sale_price: price,
          replacement_cost: cost,
          min_reorder_qty: reorder,
          steel_diameter_mm: diameter,
          bag_weight_kg: bagWeight,
          opening_qty: openingQty,
          warehouse: String(warehouse),
        });
      }
    });

    if (ignoredColumns.length > 0) {
      warnings.push(`تنبيه: توجد أعمدة في الملف لم يتم التعرف عليها وسيتم تجاهلها: ${ignoredColumns.join("، ")}.`);
    }
    if (missingCostCount > 0) {
      warnings.push(`تنبيه: يوجد ${missingCostCount} صف بتكلفة استبدال 0 أو غير محددة (تأكد من وجود عمود «التكلفة» أو «cost» إذا لم يكن هذا مقصوداً).`);
    }

    return {
      totalRows: rows.length,
      validCount: validRows.length,
      invalidCount: new Set(errors.map((error) => error.rowNumber)).size,
      errors,
      validRows,
      ignoredColumns,
      warnings,
    };
  }

  static validateOpeningStockData(rows: any[]): DryRunResult {
    const errors: DryRunRowError[] = [];
    const validRows: any[] = [];
    const warnings: string[] = [];

    const aliasGroups = {
      code: ["كود الصنف", "الكود", "code", "product_code", "sku"],
      warehouse: ["المخزن", "المستودع", "warehouse", "warehouse_name"],
      qty: ["الكمية الافتتاحية", "الرصيد الافتتاحي", "الكمية", "opening_qty", "opening_balance", "quantity", "qty"],
      cost: ["تكلفة الوحدة", "التكلفة", "سعر التكلفة", "unit_cost", "cost", "replacement_cost"],
      reason: ["السبب", "ملاحظات", "reason", "notes"],
    };
    const allKnownKeys = new Set(Object.values(aliasGroups).flat().map((a) => this.normalizeKey(a)));
    const rawHeaders = new Set<string>();
    rows.forEach((r) => {
      if (r && typeof r === "object") Object.keys(r).forEach((k) => rawHeaders.add(k));
    });
    const ignoredColumns = Array.from(rawHeaders).filter((h) => !allKnownKeys.has(this.normalizeKey(h)));

    rows.forEach((row, index) => {
      const rowNum = index + 2;
      const code = this.sanitizeValue(this.getField(row, aliasGroups.code).value);
      const warehouse = this.sanitizeValue(this.getField(row, aliasGroups.warehouse).value);
      const rawQty = this.getField(row, aliasGroups.qty).value;
      const qty = Number(rawQty);
      const rawCost = this.getField(row, aliasGroups.cost).value;
      const cost = rawCost === undefined ? null : Number(rawCost);
      const reason = this.sanitizeValue(this.getField(row, aliasGroups.reason).value) || "استيراد رصيد افتتاحي من Excel";

      let hasError = false;
      if (!code) {
        errors.push({ rowNumber: rowNum, field: "code", error: "كود الصنف مطلوب", rawValue: code });
        hasError = true;
      }
      if (!warehouse) {
        errors.push({ rowNumber: rowNum, field: "warehouse", error: "اسم المخزن مطلوب", rawValue: warehouse });
        hasError = true;
      }
      if (rawQty === undefined || !Number.isFinite(qty) || qty <= 0) {
        errors.push({ rowNumber: rowNum, field: "opening_qty", error: "الكمية الافتتاحية يجب أن تكون أكبر من الصفر", rawValue: rawQty });
        hasError = true;
      }
      if (cost !== null && (!Number.isFinite(cost) || cost < 0)) {
        errors.push({ rowNumber: rowNum, field: "unit_cost", error: "التكلفة يجب أن تكون رقماً غير سالب", rawValue: rawCost });
        hasError = true;
      }

      if (!hasError) {
        validRows.push({
          code: String(code),
          warehouse: String(warehouse),
          opening_qty: qty,
          unit_cost: cost,
          reason: String(reason),
        });
      }
    });

    if (ignoredColumns.length > 0) {
      warnings.push(`تنبيه: الأعمدة غير المعروفة سيتم تجاهلها: ${ignoredColumns.join("، ")}.`);
    }

    return {
      totalRows: rows.length,
      validCount: validRows.length,
      invalidCount: new Set(errors.map((e) => e.rowNumber)).size,
      errors,
      validRows,
      ignoredColumns,
      warnings,
    };
  }
}
