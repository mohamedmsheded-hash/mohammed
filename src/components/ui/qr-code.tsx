"use client";

import React, { useMemo } from "react";
import { generateQrMatrix } from "@/lib/qr-encoder";

interface QrCodeSvgProps {
  value: string;
  size?: number;
  className?: string;
  title?: string;
}

export function QrCodeSvg({ value, size = 140, className = "", title }: QrCodeSvgProps) {
  const matrix = useMemo(() => generateQrMatrix(value || "SHADEED-ERP"), [value]);
  const n = matrix.length;
  const quiet = 2;
  const total = n + quiet * 2;

  return (
    <svg
      width={size}
      height={size}
      viewBox={`0 0 ${total} ${total}`}
      className={className}
      role="img"
      aria-label={title || "QR Code"}
      shapeRendering="crispEdges"
    >
      <rect width={total} height={total} fill="#ffffff" />
      {matrix.map((row, r) =>
        row.map((dark, c) =>
          dark ? (
            <rect
              key={`${r}-${c}`}
              x={c + quiet}
              y={r + quiet}
              width={1}
              height={1}
              fill="#111827"
            />
          ) : null
        )
      )}
    </svg>
  );
}
