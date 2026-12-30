import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Steady — AI-Assisted Autonomous Investing",
  description:
    "Self-hosted ETF (Alpaca) and Crypto (Binance) automated investing dashboard with strict risk limits, Gemini research, and Telegram approvals.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className="dark">
      <body>{children}</body>
    </html>
  );
}
