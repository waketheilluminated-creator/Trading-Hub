import type { Metadata } from "next";
import { Inter } from "next/font/google";
import "./globals.css";
import "./theme-light.css";
import { THEME_BOOTSTRAP_SCRIPT } from "@/lib/theme.ts";

const inter = Inter({
  variable: "--font-inter",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "Trading Hub",
  description: "A focused crypto charting, Pine indicator, and experimental AI analysis workspace.",
  icons: { icon: "/favicon.svg" },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    // The bootstrap script may add the theme class before hydration, so the
    // <html> class attribute is allowed to differ from the server render.
    <html lang="en" suppressHydrationWarning>
      <head>
        {/* Static, constant script (no user input): applies the saved theme before first paint. */}
        <script id="th-theme-bootstrap" dangerouslySetInnerHTML={{ __html: THEME_BOOTSTRAP_SCRIPT }} />
      </head>
      <body className={inter.variable}>
        {children}
      </body>
    </html>
  );
}
