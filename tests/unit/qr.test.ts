import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { BinaryBitmap, HybridBinarizer, QRCodeReader, RGBLuminanceSource } from "@zxing/library";
import { generateQrMatrix } from "../../src/lib/qr-encoder";
import { QrCodeSvg } from "../../src/components/ui/qr-code";

describe("Pure TS ISO/IEC 18004 QR Code Generator", () => {
  it("generates a square boolean matrix with standard 7x7 finder patterns", () => {
    const matrix = generateQrMatrix("https://shadeed.erp/reservations/123e4567-e89b-12d3-a456-426614174000");
    const size = matrix.length;
    expect(size).toBeGreaterThanOrEqual(21);
    expect(matrix.every((row) => row.length === size)).toBe(true);

    // Top-left finder corners must be dark
    expect(matrix[0][0]).toBe(true);
    expect(matrix[0][6]).toBe(true);
    expect(matrix[6][0]).toBe(true);
    expect(matrix[6][6]).toBe(true);
    // Inner white ring at (1,1) and dark center at (3,3)
    expect(matrix[1][1]).toBe(false);
    expect(matrix[3][3]).toBe(true);
  });

  it("handles Arabic/UTF-8 text cleanly without throwing", () => {
    const matrix = generateQrMatrix("حجز-2026-0001");
    expect(matrix.length).toBeGreaterThanOrEqual(21);
  });

  it("renders the required four-module quiet zone", () => {
    const value = "SHADEED-EMPLOYEE:123e4567-e89b-12d3-a456-426614174000";
    const expectedSize = generateQrMatrix(value).length + 8;
    const markup = renderToStaticMarkup(createElement(QrCodeSvg, { value }));

    expect(markup).toContain(`viewBox="0 0 ${expectedSize} ${expectedSize}"`);
  });

  it("round-trips an employee QR through the ZXing decoder", () => {
    const value = "SHADEED-EMPLOYEE:123e4567-e89b-12d3-a456-426614174000";
    const matrix = generateQrMatrix(value);
    const scale = 5;
    const quiet = 4;
    const dimension = (matrix.length + quiet * 2) * scale;
    const luminances = new Uint8ClampedArray(dimension * dimension).fill(255);

    matrix.forEach((row, rowIndex) => row.forEach((dark, columnIndex) => {
      if (!dark) return;
      for (let y = (rowIndex + quiet) * scale; y < (rowIndex + quiet + 1) * scale; y++) {
        for (let x = (columnIndex + quiet) * scale; x < (columnIndex + quiet + 1) * scale; x++) {
          luminances[y * dimension + x] = 0;
        }
      }
    }));

    const bitmap = new BinaryBitmap(new HybridBinarizer(new RGBLuminanceSource(luminances, dimension, dimension)));
    const decoded = new QRCodeReader().decode(bitmap);

    expect(decoded.getText()).toBe(value);
  });
});
