"use client";

import { useEffect, useRef, useState } from "react";
import { Camera, X } from "lucide-react";

interface BarcodeScannerProps {
  onDetected: (value: string) => void;
  onClose: () => void;
  formats?: string[];
  title?: string;
}

export function BarcodeScanner({ onDetected, onClose, formats, title = "مسح باركود الصنف" }: BarcodeScannerProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const onDetectedRef = useRef(onDetected);
  const [error, setError] = useState("");
  const [starting, setStarting] = useState(true);

  onDetectedRef.current = onDetected;

  useEffect(() => {
    let stream: MediaStream | null = null;
    let controls: { stop: () => void } | null = null;
    let frameId = 0;
    let stopped = false;

    const start = async () => {
      try {
        const video = videoRef.current;
        if (!video) return;

        const startZxing = async () => {
          const { BrowserMultiFormatReader, BrowserQRCodeReader } = await import("@zxing/browser");
          const reader = formats?.includes("qr_code")
            ? new BrowserQRCodeReader()
            : new BrowserMultiFormatReader();
          controls = await reader.decodeFromVideoDevice(undefined, video, (result) => {
            if (!result || stopped) return;
            stopped = true;
            onDetectedRef.current(result.getText());
          });
          if (stopped) controls.stop();
          setStarting(false);
        };

        const Detector = (window as any).BarcodeDetector;
        if (!Detector || !navigator.mediaDevices?.getUserMedia) {
          await startZxing();
          return;
        }

        const supported = await Detector.getSupportedFormats();
        const requestedFormats = formats || ["ean_13", "ean_8", "upc_a", "upc_e", "code_128", "code_39", "itf"];
        const activeFormats = requestedFormats.filter((format) => supported.includes(format));
        if (activeFormats.length === 0) {
          await startZxing();
          return;
        }

        const detector = new Detector({ formats: activeFormats });
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" } }, audio: false });
        video.srcObject = stream;
        await video.play();
        setStarting(false);

        const scan = async () => {
          if (stopped || !videoRef.current) return;
          try {
            const results = await detector.detect(videoRef.current);
            const value = results.find((result: { rawValue?: string }) => result.rawValue)?.rawValue;
            if (value) {
              stopped = true;
              onDetectedRef.current(value);
              return;
            }
          } catch {
            setError("تعذر قراءة الصورة من الكاميرا. حاول تثبيت الهاتف وتحسين الإضاءة.");
            return;
          }
          frameId = window.setTimeout(scan, 120) as unknown as number;
        };
        void scan();
      } catch (cause) {
        const name = (cause as DOMException)?.name;
        setError(name === "NotAllowedError" ? "لم يتم السماح باستخدام الكاميرا." : "تعذر تشغيل الكاميرا على هذا الجهاز.");
        setStarting(false);
      }
    };

    void start();
    return () => {
      stopped = true;
      window.clearTimeout(frameId);
      controls?.stop();
      stream?.getTracks().forEach((track) => track.stop());
    };
  }, []);

  return (
    <div className="fixed inset-0 z-[120] flex items-center justify-center bg-black/75 p-4" role="dialog" aria-modal="true" aria-label={title}>
      <div className="w-full max-w-lg overflow-hidden rounded-lg bg-white shadow-2xl">
        <div className="flex items-center justify-between border-b p-4">
          <h2 className="flex items-center gap-2 text-sm font-extrabold"><Camera className="h-4 w-4" />{title}</h2>
          <button type="button" onClick={onClose} className="rounded p-1 text-gray-600 hover:bg-gray-100" aria-label="إغلاق ماسح الباركود"><X className="h-5 w-5" /></button>
        </div>
        <div className="space-y-3 p-4">
          <video ref={videoRef} className="aspect-video w-full rounded bg-black object-cover" playsInline muted />
          {starting && <p className="text-center text-xs text-gray-600">جارٍ تشغيل الكاميرا...</p>}
          {error && <p role="alert" className="text-center text-xs font-bold text-rose-700">{error}</p>}
          {!error && <p className="text-center text-xs text-gray-600">وجّه الكاميرا إلى الرمز.</p>}
        </div>
      </div>
    </div>
  );
}