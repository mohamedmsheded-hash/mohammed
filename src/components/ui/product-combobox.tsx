"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { Barcode, Search, X } from "lucide-react";
import { formatCurrency, formatUnitLabel } from "@/lib/utils";

export interface ComboboxProductItem {
  id: string;
  code: string;
  barcode?: string | null;
  name: string;
  unitLabel: string;
  tierPrice: number;
  warehouseStock: number | null;
}

interface ProductComboboxProps {
  items: ComboboxProductItem[];
  value?: string;
  placeholder?: string;
  emptyMessage?: string;
  tierLabel?: string;
  showStock?: boolean;
  clearOnSelect?: boolean;
  inputId?: string;
  ariaLabel?: string;
  ariaInvalid?: boolean;
  className?: string;
  onSelect: (item: ComboboxProductItem) => void;
  onClear?: () => void;
  leadingIcon?: "search" | "barcode";
}

function normalizeSearch(value: string): string {
  return value
    .toLowerCase()
    .replace(/[أإآ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ة/g, "ه")
    .replace(/\s+/g, " ")
    .trim();
}

export function ProductCombobox({
  items,
  value = "",
  placeholder = "ابحث باسم الصنف أو الكود أو الباركود…",
  emptyMessage = "لا يوجد صنف مطابق لهذا الكود أو الاسم",
  tierLabel = "قطاعي",
  showStock = true,
  clearOnSelect = false,
  inputId,
  ariaLabel,
  ariaInvalid,
  className = "",
  onSelect,
  onClear,
  leadingIcon = "search",
}: ProductComboboxProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);

  const selectedItem = useMemo(() => items.find((i) => i.id === value) || null, [items, value]);
  const [query, setQuery] = useState(clearOnSelect ? "" : selectedItem?.name || "");
  const [isOpen, setIsOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const [notFoundFeedback, setNotFoundFeedback] = useState("");

  useEffect(() => {
    if (!clearOnSelect && !isOpen) {
      setQuery(selectedItem?.name || "");
    }
  }, [clearOnSelect, isOpen, selectedItem?.name]);

  const filteredItems = useMemo(() => {
    const q = normalizeSearch(query);
    if (!q) return items.slice(0, 40);
    return items
      .filter((item) => {
        const hayName = normalizeSearch(item.name);
        const hayCode = normalizeSearch(item.code);
        const hayBarcode = normalizeSearch(item.barcode || "");
        return hayName.includes(q) || hayCode.includes(q) || hayBarcode.includes(q);
      })
      .slice(0, 40);
  }, [items, query]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query, isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const handleOutside = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setIsOpen(false);
        if (!clearOnSelect) {
          setQuery(selectedItem?.name || "");
        }
      }
    };
    document.addEventListener("mousedown", handleOutside);
    return () => document.removeEventListener("mousedown", handleOutside);
  }, [clearOnSelect, isOpen, selectedItem?.name]);

  useEffect(() => {
    if (!isOpen || !listRef.current) return;
    const activeEl = listRef.current.querySelector<HTMLElement>(`[data-idx="${activeIndex}"]`);
    activeEl?.scrollIntoView({ block: "nearest" });
  }, [activeIndex, isOpen]);

  const commitSelection = (item: ComboboxProductItem) => {
    setNotFoundFeedback("");
    onSelect(item);
    setIsOpen(false);
    setQuery(clearOnSelect ? "" : item.name);
  };

  const handleSubmitQuery = () => {
    const raw = query.trim();
    if (!raw) return;
    const exactMatch = items.find(
      (item) =>
        (item.barcode && item.barcode.toLowerCase() === raw.toLowerCase()) ||
        item.code.toLowerCase() === raw.toLowerCase() ||
        normalizeSearch(item.name) === normalizeSearch(raw)
    );
    if (exactMatch) {
      commitSelection(exactMatch);
      return;
    }
    if (filteredItems.length > 0 && filteredItems[activeIndex]) {
      commitSelection(filteredItems[activeIndex]);
      return;
    }
    setNotFoundFeedback(emptyMessage);
    setIsOpen(true);
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      if (!isOpen) {
        setIsOpen(true);
        return;
      }
      setActiveIndex((idx) => (filteredItems.length > 0 ? Math.min(idx + 1, filteredItems.length - 1) : 0));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      if (!isOpen) return;
      setActiveIndex((idx) => Math.max(0, idx - 1));
    } else if (event.key === "Enter") {
      event.preventDefault();
      handleSubmitQuery();
    } else if (event.key === "Escape") {
      setIsOpen(false);
      setNotFoundFeedback("");
      if (!clearOnSelect) setQuery(selectedItem?.name || "");
      inputRef.current?.blur();
    }
  };

  const listboxId = inputId ? `${inputId}-listbox` : undefined;
  const Icon = leadingIcon === "barcode" ? Barcode : Search;

  return (
    <div ref={containerRef} className={`relative ${className}`}>
      <div className="relative flex items-center">
        <Icon className="pointer-events-none absolute right-2.5 h-3.5 w-3.5 text-muted" aria-hidden="true" />
        <input
          ref={inputRef}
          id={inputId}
          type="text"
          role="combobox"
          autoComplete="off"
          aria-autocomplete="list"
          aria-expanded={isOpen}
          aria-controls={listboxId}
          aria-label={ariaLabel || placeholder}
          aria-invalid={ariaInvalid}
          value={query}
          placeholder={placeholder}
          onFocus={() => {
            setIsOpen(true);
            if (!clearOnSelect && selectedItem && query === selectedItem.name) {
              inputRef.current?.select();
            }
          }}
          onChange={(event) => {
            setQuery(event.target.value);
            setNotFoundFeedback("");
            setIsOpen(true);
          }}
          onKeyDown={handleKeyDown}
          className={`h-9 w-full rounded-lg border bg-white pr-8 pl-7 text-xs font-bold outline-none transition-colors focus:border-brand focus:ring-1 focus:ring-brand/30 ${
            ariaInvalid ? "border-rose-500 bg-rose-50/40" : "border-border"
          }`}
        />
        {(query || (!clearOnSelect && value)) && (
          <button
            type="button"
            tabIndex={-1}
            aria-label="مسح البحث"
            onClick={() => {
              setQuery("");
              setNotFoundFeedback("");
              onClear?.();
              inputRef.current?.focus();
              setIsOpen(true);
            }}
            className="absolute left-1.5 rounded p-1 text-muted hover:bg-gray-100 hover:text-foreground"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        )}
      </div>

      {isOpen && (
        <ul
          ref={listRef}
          id={listboxId}
          role="listbox"
          className="absolute right-0 left-0 z-50 mt-1 max-h-72 overflow-y-auto rounded-xl border border-border bg-white p-1 shadow-xl text-xs"
        >
          {filteredItems.length === 0 ? (
            <li role="option" aria-selected={false} className="px-3 py-4 text-center font-bold text-rose-700">
              {emptyMessage}
            </li>
          ) : (
            filteredItems.map((item, index) => {
              const isHighlighted = index === activeIndex;
              const isSelected = item.id === value && !clearOnSelect;
              const hasZeroOrLessStock = showStock && item.warehouseStock !== null && item.warehouseStock <= 0;
              return (
                <li
                  key={item.id}
                  data-idx={index}
                  role="option"
                  aria-selected={isHighlighted || isSelected}
                  onMouseEnter={() => setActiveIndex(index)}
                  onMouseDown={(event) => {
                    event.preventDefault();
                    commitSelection(item);
                  }}
                  className={`cursor-pointer rounded-lg px-3 py-2 transition-colors ${
                    isHighlighted ? "bg-brand-soft text-brand-dark" : isSelected ? "bg-amber-50/70" : "hover:bg-gray-50"
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <span className="block font-extrabold text-foreground truncate">{item.name}</span>
                      <span className="block text-[10px] text-muted">
                        الكود: {item.code}
                        {item.barcode ? ` · باركود: ${item.barcode}` : ""}
                        {` · الوحدة: ${formatUnitLabel(item.unitLabel, item.unitLabel)}`}
                      </span>
                    </div>
                    <div className="shrink-0 text-left">
                      <span className="block font-extrabold text-brand">
                        {formatCurrency(item.tierPrice)}
                        <span className="mr-1 text-[9px] font-bold text-muted">({tierLabel})</span>
                      </span>
                      {showStock && item.warehouseStock !== null && (
                        <span className={`block text-[10px] font-bold ${hasZeroOrLessStock ? "text-rose-700" : "text-emerald-700"}`}>
                          {hasZeroOrLessStock
                            ? "لا يوجد رصيد بالمخزن"
                            : `متاح: ${Number(item.warehouseStock.toFixed(3))} ${formatUnitLabel(item.unitLabel, item.unitLabel)}`}
                        </span>
                      )}
                    </div>
                  </div>
                </li>
              );
            })
          )}
        </ul>
      )}

      {notFoundFeedback && !isOpen && (
        <p role="alert" className="mt-1 text-[11px] font-bold text-rose-700">
          {notFoundFeedback}
        </p>
      )}
    </div>
  );
}
