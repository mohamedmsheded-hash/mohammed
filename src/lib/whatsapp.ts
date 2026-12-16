/**
 * WhatsApp message formatting and dispatch utilities.
 * Supports free direct `wa.me` share links immediately, plus optional API webhook dispatch
 * when configured in Organization Settings.
 */

export function normalizeEgyptianPhoneForWhatsApp(phone?: string | null): string {
  if (!phone) return "";
  const digits = phone.replace(/\D/g, "");
  if (digits.startsWith("00")) return digits.slice(2);
  if (digits.startsWith("20")) return digits;
  if (digits.startsWith("0") && digits.length === 11) return "2" + digits;
  if (digits.length === 10) return "20" + digits;
  return digits;
}

export function buildWhatsAppUrl(phone: string | null | undefined, message: string): string {
  const normalized = normalizeEgyptianPhoneForWhatsApp(phone);
  const base = normalized ? `https://wa.me/${normalized}` : "https://wa.me/";
  return `${base}?text=${encodeURIComponent(message)}`;
}

export function formatInvoiceWhatsAppMessage(params: {
  orgName?: string;
  docTypeLabel: string;
  docNumber: string;
  customerName: string;
  date: string;
  totalAmount: number;
  paidAmount: number;
  remainingAmount: number;
  itemsSummary?: string;
  qrLink?: string;
}): string {
  const lines = [
    `*${params.orgName || "شركة شديد لتجارة مواد البناء"}*`,
    `📄 *${params.docTypeLabel} رقم:* ${params.docNumber}`,
    `👤 *العميل:* ${params.customerName}`,
    `📅 *التاريخ:* ${params.date}`,
    params.itemsSummary ? `📦 *الأصناف:* ${params.itemsSummary}` : "",
    `💵 *الإجمالي:* ${params.totalAmount.toLocaleString("en-US", { minimumFractionDigits: 2 })} ج.م`,
    `✅ *المدفوع:* ${params.paidAmount.toLocaleString("en-US", { minimumFractionDigits: 2 })} ج.م`,
    `⏳ *المتبقي:* ${params.remainingAmount.toLocaleString("en-US", { minimumFractionDigits: 2 })} ج.م`,
    params.qrLink ? `🔗 *رابط الإيصال / المتابعة:* ${params.qrLink}` : "",
  ].filter(Boolean);

  return lines.join("\n");
}
