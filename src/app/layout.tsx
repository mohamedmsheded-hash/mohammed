import type { Metadata, Viewport } from "next";
import { RealtimeProvider } from "@/components/realtime/realtime-provider";
import { PwaRegister } from "@/components/pwa/pwa-register";
import { ShellProvider } from "@/components/layout/shell-context";
import { SpeedInsights } from "@vercel/speed-insights/next";
import "./globals.css";

export const metadata: Metadata = {
  title: "شركة شديد لتجارة مواد البناء — منظومة الإدارة المتكاملة",
  description: "نظام شامل ومتكامل لإدارة مخازن مواد البناء، المبيعات، المشتريات، وتكلفة المخزون والحسابات",
  manifest: "/manifest.json",
  icons: {
    icon: [
      { url: "/icons/app-icon-192.png", sizes: "192x192", type: "image/png" },
      { url: "/icons/app-icon-512.png", sizes: "512x512", type: "image/png" },
    ],
  },
  appleWebApp: { capable: true, statusBarStyle: "default", title: "شركة شديد ERP" },
};

export const viewport: Viewport = {
  themeColor: "#e97825",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="ar" dir="rtl">
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link
          href="https://fonts.googleapis.com/css2?family=Cairo:wght@400;500;600;700;800&display=swap"
          rel="stylesheet"
        />
      </head>
      <body className="bg-background text-foreground min-h-screen antialiased">
        <PwaRegister />
        <RealtimeProvider>
          <ShellProvider>{children}</ShellProvider>
        </RealtimeProvider>
        {process.env.NODE_ENV === "production" && <SpeedInsights />}
      </body>
    </html>
  );
}
