import { randomUUID } from "node:crypto";

export function generateEntityCode(prefix: string): string {
  const normalizedPrefix = prefix.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 3);
  if (normalizedPrefix.length < 2) throw new Error("بادئة الكود غير صالحة");
  return `${normalizedPrefix}-${randomUUID().replace(/-/g, "").slice(0, 16).toUpperCase()}`;
}