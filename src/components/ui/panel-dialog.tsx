"use client";

import React, { useEffect, useRef } from "react";

interface PanelDialogProps {
  children: React.ReactNode;
  ariaLabel?: string;
  ariaLabelledBy?: string;
  onClose: () => void;
  className?: string;
  panelClassName?: string;
  initialFocusSelector?: string;
}

const FOCUSABLE_SELECTOR =
  "button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex='-1'])";

export function PanelDialog({
  children,
  ariaLabel,
  ariaLabelledBy,
  onClose,
  className = "fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4",
  panelClassName,
  initialFocusSelector,
}: PanelDialogProps) {
  const overlayRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    const previousFocus = document.activeElement as HTMLElement | null;
    const panel = panelRef.current;
    const overlay = overlayRef.current;
    if (!panel || !overlay) return;

    const previousBodyOverflow = document.body.style.overflow;
    const inertedElements: Array<{ element: HTMLElement; wasInert: boolean }> = [];
    let current: HTMLElement = overlay;
    while (current.parentElement) {
      const parent = current.parentElement;
      for (const child of Array.from(parent.children)) {
        if (child === current || !(child instanceof HTMLElement)) continue;
        inertedElements.push({ element: child, wasInert: child.inert });
        child.inert = true;
      }
      if (parent === document.body) break;
      current = parent;
    }

    document.body.dataset.modalOpen = "true";
    document.body.style.overflow = "hidden";
    const focusable = panel.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR);
    const initialTarget = initialFocusSelector
      ? panel.querySelector<HTMLElement>(initialFocusSelector)
      : focusable[0];
    (initialTarget || panel).focus();

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onCloseRef.current();
        return;
      }
      if (event.key !== "Tab") return;

      const targets = Array.from(panel.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR))
        .filter((element) => element.offsetParent !== null);
      if (targets.length === 0) {
        event.preventDefault();
        panel.focus();
        return;
      }

      const first = targets[0];
      const last = targets[targets.length - 1];
      const activeElement = document.activeElement as HTMLElement | null;
      if (!activeElement || !panel.contains(activeElement)) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      } else if (event.shiftKey && activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      delete document.body.dataset.modalOpen;
      document.body.style.overflow = previousBodyOverflow;
      inertedElements.forEach(({ element, wasInert }) => {
        element.inert = wasInert;
      });
      if (
        previousFocus?.isConnected &&
        !previousFocus.matches(":disabled") &&
        !previousFocus.closest("[inert]")
      ) {
        previousFocus.focus();
      } else {
        const fallbackFocus = Array.from(document.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).find(
          (element) =>
            !overlay.contains(element) &&
            element.offsetParent !== null &&
            !element.closest("[inert]")
        );
        fallbackFocus?.focus();
      }
    };
  }, [initialFocusSelector]);

  return (
    <div
      ref={overlayRef}
      className={className}
      role="dialog"
      aria-modal="true"
      aria-label={ariaLabel}
      aria-labelledby={ariaLabelledBy}
      tabIndex={-1}
      onMouseDown={(event) => {
        if (event.target === overlayRef.current) onClose();
      }}
    >
      <div ref={panelRef} tabIndex={-1} className={panelClassName}>
        {children}
      </div>
    </div>
  );
}
