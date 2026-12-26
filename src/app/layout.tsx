import type { Metadata, Viewport } from "next";
import { Baloo_2, IBM_Plex_Mono, Mukta } from "next/font/google";
import "./globals.css";

// Baloo and Mukta are from Ek Type in Mumbai and cover Devanagari, so Hindi and English match.
const baloo = Baloo_2({ subsets: ["latin", "devanagari"], weight: ["600", "700"], variable: "--font-baloo" });
const mukta = Mukta({ subsets: ["latin", "devanagari"], weight: ["400", "600"], variable: "--font-mukta" });
const plex = IBM_Plex_Mono({ subsets: ["latin", "latin-ext"], weight: ["400", "600"], variable: "--font-plex" });

export const metadata: Metadata = {
  title: "Twiggy Genie: order food by asking",
  description:
    "Order food in plain words, from Twiggy or any MCP assistant. Every order is checked against your diet, allergies and budget.",
  appleWebApp: { capable: true, title: "Twiggy", statusBarStyle: "black-translucent" },
};
// "cover" tells us how much of the screen the clock and the home bar take, so an installed Twiggy can stay clear of them.
export const viewport: Viewport = { themeColor: "#0f3029", width: "device-width", initialScale: 1, viewportFit: "cover" };

export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${baloo.variable} ${mukta.variable} ${plex.variable}`}>
      <body>{children}</body>
    </html>
  );
}
