import { describe, expect, it } from "vitest";
import { generateQrMatrix } from "../../src/lib/qr-encoder";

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
});
