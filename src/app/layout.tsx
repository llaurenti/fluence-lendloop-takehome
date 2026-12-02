import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "LendLoop — Neighborhood Tool-Lending Board",
  description:
    "Hyperlocal tool sharing with Functional Tactical DDD invariants, Ports & Adapters, and HMAC-signed n8n automation.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen">{children}</body>
    </html>
  );
}
