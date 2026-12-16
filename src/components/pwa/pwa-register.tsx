"use client";

import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { Download } from "lucide-react";
import { Button } from "@/components/ui/button";

type InstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
};

export function PwaRegister() {
  const pathname = usePathname();
  const [installPrompt, setInstallPrompt] = useState<InstallPromptEvent | null>(null);
  const [offline, setOffline] = useState(false);
  const [overlayOpen, setOverlayOpen] = useState(false);

  useEffect(() => {
    setOffline(!navigator.onLine);
    const updateOverlayVisibility = () => {
      const dialogOpen = Boolean(document.querySelector('[role="dialog"][aria-modal="true"]'));
      setOverlayOpen(dialogOpen);
      document.documentElement.setAttribute("data-overlay-open", dialogOpen ? "true" : "false");
    };
    updateOverlayVisibility();
    const overlayObserver = new MutationObserver(updateOverlayVisibility);
    overlayObserver.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["role", "aria-modal"] });
    const updateConnection = () => setOffline(!navigator.onLine);
    const captureInstallPrompt = (event: Event) => {
      event.preventDefault();
      setInstallPrompt(event as InstallPromptEvent);
    };

    window.addEventListener("online", updateConnection);
    window.addEventListener("offline", updateConnection);
    window.addEventListener("beforeinstallprompt", captureInstallPrompt);
    if ("serviceWorker" in navigator) {
      void navigator.serviceWorker.register("/sw.js").catch((error) => {
        console.error("Service worker registration failed", error);
      });
    }

    return () => {
      overlayObserver.disconnect();
      document.documentElement.removeAttribute("data-overlay-open");
      window.removeEventListener("online", updateConnection);
      window.removeEventListener("offline", updateConnection);
      window.removeEventListener("beforeinstallprompt", captureInstallPrompt);
    };
  }, []);

  const install = async () => {
    if (!installPrompt) return;
    await installPrompt.prompt();
    await installPrompt.userChoice;
    setInstallPrompt(null);
  };

  return (
    <>
      {offline && (
        <div role="status" className="fixed bottom-[calc(4.5rem+env(safe-area-inset-bottom))] left-3 z-[100] rounded-md bg-amber-100 px-3 py-2 text-xs font-bold text-amber-950 shadow md:bottom-3">
          غير متصل بالإنترنت
        </div>
      )}
      {installPrompt && !overlayOpen && pathname !== "/login" && pathname !== "/access-denied" && (
        <div className="fixed bottom-4 left-4 z-40 hidden print:hidden md:block">
          <Button size="sm" onClick={install} className="shadow-lg">
            <Download className="h-4 w-4" />
            <span>تثبيت التطبيق</span>
          </Button>
        </div>
      )}
    </>
  );
}