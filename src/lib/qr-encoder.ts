import QRCode from "qrcode";

export function generateQrMatrix(text: string): boolean[][] {
  const modules = QRCode.create(text, { errorCorrectionLevel: "L" }).modules;

  return Array.from({ length: modules.size }, (_, row) =>
    Array.from({ length: modules.size }, (_, column) => modules.get(row, column) === 1)
  );
}