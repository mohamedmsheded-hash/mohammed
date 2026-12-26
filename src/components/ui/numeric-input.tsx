"use client";

import { useEffect, useRef, useState, type InputHTMLAttributes } from "react";

type NumericInputProps = Omit<InputHTMLAttributes<HTMLInputElement>, "value"> & {
  value: number | string | null | undefined;
};

function displayValue(value: NumericInputProps["value"]) {
  if (value === null || value === undefined || value === 0 || value === "0") return "";
  return String(value);
}

export function NumericInput({ value, onChange, onFocus, onBlur, onInput, onInvalid, max, ...props }: NumericInputProps) {
  const [draft, setDraft] = useState(() => displayValue(value));
  const isFocused = useRef(false);

  useEffect(() => {
    if (!isFocused.current) setDraft(displayValue(value));
  }, [value]);

  return (
    <input
      {...props}
      type="number"
      max={max}
      value={draft}
      onChange={(event) => {
        const rawValue = event.currentTarget.value;
        event.currentTarget.setCustomValidity("");
        setDraft(rawValue);
        onChange?.(event);
      }}
      onInput={(event) => {
        event.currentTarget.setCustomValidity("");
        onInput?.(event);
      }}
      onInvalid={(event) => {
        onInvalid?.(event);
        const input = event.currentTarget;
        if (input.validity.customError) return;
        const labelText = input.labels?.[0]?.textContent
          || input.parentElement?.querySelector("label")?.textContent
          || input.getAttribute("aria-label")
          || "";
        const label = labelText.replace(/\s*\([^)]*\)/g, "").replace(/\s*\*\s*$/, "").trim();
        if (input.validity.valueMissing) {
          input.setCustomValidity(label ? `أدخل ${label}` : "أدخل القيمة المطلوبة");
        } else if (input.validity.rangeUnderflow) {
          input.setCustomValidity("القيمة أقل من الحد الأدنى المسموح.");
        } else if (input.validity.rangeOverflow) {
          input.setCustomValidity("القيمة تتجاوز الحد المسموح.");
        } else if (input.validity.stepMismatch || input.validity.badInput) {
          input.setCustomValidity("أدخل قيمة رقمية صحيحة.");
        }
      }}
      onFocus={(event) => {
        isFocused.current = true;
        onFocus?.(event);
      }}
      onBlur={(event) => {
        isFocused.current = false;
        setDraft(displayValue(value));
        onBlur?.(event);
      }}
    />
  );
}