"use client";

import { useEffect } from "react";

const ICON_LABELS: Array<[string, string]> = [
  ["edit", "تعديل"],
  ["trash", "حذف"],
  ["file-text", "كشف حساب"],
  ["printer", "طباعة"],
  ["x", "إغلاق"],
  ["power-off", "إيقاف"],
  ["eye", "عرض"],
  ["download", "تنزيل"],
  ["refresh", "تحديث"],
  ["menu", "القائمة"],
  ["log-out", "تسجيل الخروج"],
  ["plus", "إضافة"],
  ["save", "حفظ"],
  ["message-circle", "واتساب"],
  ["camera", "مسح باركود بالكاميرا"],
  ["check", "اعتماد"],
  ["shield", "صلاحية"],
  ["search", "بحث"],
  ["filter", "تصفية"],
  ["more", "المزيد"],
];

function iconLabel(button: HTMLButtonElement): string {
  const title = button.getAttribute("title")?.trim();
  if (title) return title;

  const svg = button.querySelector("svg");
  const iconName = svg?.getAttribute("class") || svg?.getAttribute("data-lucide") || "";
  const match = ICON_LABELS.find(([key]) => iconName.includes(key));
  return match?.[1] || "زر إجراء";
}

function matchingElements<T extends HTMLElement>(root: ParentNode, selector: string): T[] {
  const elements = Array.from(root.querySelectorAll<T>(selector));
  if (root instanceof HTMLElement && root.matches(selector)) elements.unshift(root as T);
  return elements;
}

function enhanceButtons(root: ParentNode) {
  matchingElements<HTMLButtonElement>(root, "button").forEach((button) => {
    if (button.getAttribute("aria-label") || button.textContent?.trim()) return;
    button.setAttribute("aria-label", iconLabel(button));
  });
}

function enhanceSearchLabels(root: ParentNode) {
  matchingElements<HTMLElement>(root, "input[type='text'], input[type='search'], textarea, select").forEach((control) => {
    if (control.getAttribute("aria-label") || control.getAttribute("aria-labelledby")) return;
    if (control.id && control.ownerDocument.querySelector(`label[for="${CSS.escape(control.id)}"]`)) return;

    const placeholder = control.getAttribute("placeholder")?.trim();
    const title = control.getAttribute("title")?.trim();
    const labelText = placeholder || title;
    if (!labelText) return;

    const id = control.id || `a11y-field-${Math.random().toString(36).slice(2, 10)}`;
    control.id = id;
    const label = control.ownerDocument.createElement("label");
    label.htmlFor = id;
    label.className = "sr-only";
    label.textContent = labelText;
    control.parentNode?.insertBefore(label, control);
  });
}

function enhanceHeadings(root: ParentNode) {
  matchingElements<HTMLElement>(root, "div.font-extrabold").forEach((element) => {
    if (element.getAttribute("role") === "heading") return;
    if (element.querySelector("h1,h2,h3,h4,h5,h6,[role='heading']")) return;
    if (!element.textContent?.trim()) return;
    element.setAttribute("role", "heading");
    element.setAttribute("aria-level", "2");
  });
}

function closeDialog(dialog: HTMLElement) {
  const closeButton = dialog.querySelector<HTMLButtonElement>(
    "button[aria-label*='إغلاق'], button[title*='إغلاق'], button[aria-label*='إلغاء'], button[title*='إلغاء']"
  ) || dialog.querySelector<SVGElement>("button svg.lucide-x")?.closest("button");
  closeButton?.click();
}

function enhanceDialogs(root: ParentNode) {
  matchingElements<HTMLElement>(root, "div.fixed.inset-0").forEach((dialog) => {
    if (dialog.dataset.a11yDialogEnhanced === "true") return;
    dialog.dataset.a11yDialogEnhanced = "true";
    dialog.setAttribute("role", "dialog");
    dialog.setAttribute("aria-modal", "true");
    dialog.tabIndex = -1;

    if (!dialog.getAttribute("aria-label") && !dialog.getAttribute("aria-labelledby")) {
      const heading = dialog.querySelector<HTMLElement>("h1,h2,h3,[role='heading']");
      dialog.setAttribute("aria-label", heading?.textContent?.trim() || "لوحة محتوى");
    }

    const previousFocus = document.activeElement as HTMLElement | null;
    dialog.dataset.a11yPreviousFocus = "true";
    (dialog as HTMLElement & { __previousFocus?: HTMLElement | null }).__previousFocus = previousFocus;

    const focusableSelector = "button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex='-1'])";
    const focusFirst = () => {
      const focusable = dialog.querySelector<HTMLElement>(focusableSelector);
      (focusable || dialog).focus();
    };

    dialog.addEventListener("keydown", (event) => {
      if (event.key === "Escape") {
        event.preventDefault();
        closeDialog(dialog);
        return;
      }
      if (event.key !== "Tab") return;

      const focusable = Array.from(dialog.querySelectorAll<HTMLElement>(focusableSelector))
        .filter((element) => element.offsetParent !== null);
      if (focusable.length === 0) {
        event.preventDefault();
        dialog.focus();
        return;
      }

      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    });

    window.setTimeout(focusFirst, 0);
  });
}

function enhance(root: ParentNode) {
  enhanceButtons(root);
  enhanceSearchLabels(root);
  enhanceHeadings(root);
  enhanceDialogs(root);
}

export function AccessibilityEnhancer() {
  useEffect(() => {
    enhance(document.body);

    const observer = new MutationObserver((mutations) => {
      mutations.forEach((mutation) => {
        mutation.addedNodes.forEach((node) => {
          if (node instanceof HTMLElement) enhance(node);
        });
        mutation.removedNodes.forEach((node) => {
          if (!(node instanceof HTMLElement)) return;
          const dialogs = node.matches("div.fixed.inset-0")
            ? [node]
            : Array.from(node.querySelectorAll<HTMLElement>("div.fixed.inset-0"));
          dialogs.forEach((dialog) => {
            const previousFocus = (dialog as HTMLElement & { __previousFocus?: HTMLElement | null }).__previousFocus;
            previousFocus?.focus();
          });
        });
      });
    });

    observer.observe(document.body, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, []);

  return null;
}
