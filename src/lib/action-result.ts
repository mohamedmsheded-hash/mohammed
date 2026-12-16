export type ActionResult<T = Record<string, unknown>> =
  | ({ success: true } & T & { message?: string })
  | { success: false; message: string };

export function getValidationMessage(
  issues: ReadonlyArray<{ message: string }>,
  fallback: string
): string {
  const messages = [...new Set(issues
    .map((issue) => issue.message.trim())
    .filter((message) => /[\u0600-\u06FF]/.test(message)))];

  return messages.length > 0 ? messages.join(" ") : fallback;
}

export function toArabicActionError(error: unknown, fallback: string): string {
  if (error && typeof error === "object" && "issues" in error && Array.isArray((error as { issues?: unknown }).issues)) {
    return getValidationMessage((error as { issues: Array<{ message: string }> }).issues, fallback);
  }
  const raw = error instanceof Error
    ? error.message.trim()
    : typeof error === "string"
      ? error.trim()
      : error && typeof error === "object" && "message" in error && typeof (error as { message?: unknown }).message === "string"
        ? (error as { message: string }).message.trim()
        : "";
  if (!raw) return fallback;
  if (/not authenticated|auth|jwt|session|cookie|cookies/i.test(raw)) {
    return "يرجى تسجيل الدخول أولاً لتنفيذ هذه العملية.";
  }
  if (/[\u0600-\u06FF]/.test(raw)) {
    return raw;
  }
  return fallback;
}

export async function withSafeRevalidation<T extends Record<string, unknown>>(
  result: T & { success: true },
  revalidate: () => void
): Promise<(T & { success: true; message: string })> {
  try {
    revalidate();
  } catch {
    return { ...result, success: true, message: "تم تطبيق التغيير، لكن تعذر تحديث الشاشة فوراً. أعد تحميل الصفحة للتأكيد." };
  }
  return { ...result, success: true, message: "تم تطبيق التغيير بنجاح." };
}
