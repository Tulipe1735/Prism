import type { Viewport } from "next";
import type { ReactNode } from "react";
import "./globals.css";

export const metadata = { title: "Prism" };

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="zh-CN">
      <body>{children}</body>
    </html>
  );
}
