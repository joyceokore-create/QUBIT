import type { Metadata } from "next";
import localFont from "next/font/local";
import { TooltipProvider } from "@/components/ui/tooltip";
import { Toaster } from "@/components/ui/sonner";
import { ThemeProvider } from "@/components/theme/theme-provider";
import "./globals.css";

// Fonts are self-hosted (src/app/fonts, Latin subset, all SIL OFL) rather than fetched from
// Google at build time: Google sometimes answers with /l/font?kit= URLs that the Turbopack
// font loader can't resolve, which failed the production Docker build.

// ONE typeface for the whole app (headings, body, numbers, codes): Inter, exposed as
// --font-app. Every font token in globals.css (--font-display/-body/-num, Tailwind's
// font-sans/-mono/-heading/-data) resolves to it, so switching the app to another face is
// this block only: drop the new .woff2 in ./fonts and point `src` at it (e.g. Plus Jakarta
// Sans, weights 400–800). Numbers stay aligned via tabular figures (globals.css).
// Spare faces kept in ./fonts but NOT loaded (only the file named in `src` is served):
// jakarta-400-800 (Plus Jakarta Sans), archivo-500-800, instrument-sans-400-700,
// plex-mono-400/500/600 (IBM Plex Mono).
const appFont = localFont({
  variable: "--font-app",
  src: [{ path: "./fonts/inter-300-800.woff2", weight: "300 800", style: "normal" }],
});

export const metadata: Metadata = {
  title: "QUBIT — Enterprise PPM",
  description: "Portfolio & Programme Management for Riverbank Group",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      suppressHydrationWarning
      className={appFont.variable}
    >
      <body className="antialiased">
        <ThemeProvider>
          <TooltipProvider>
            {children}
            <Toaster />
          </TooltipProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
