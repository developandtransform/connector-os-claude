import "./globals.css";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Routing OS",
  description: "Signal â†’ Match â†’ Enrich â†’ Route â†’ Deal",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
