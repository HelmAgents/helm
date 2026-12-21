import type { Metadata, Viewport } from "next";
import "@fontsource-variable/fraunces/full.css";
import "@fontsource-variable/fraunces/full-italic.css";
import "@fontsource-variable/manrope/index.css";
import "@fontsource/jetbrains-mono/400.css";
import "@fontsource/jetbrains-mono/500.css";
import "./design.css";
import "./app.css";
import { Header } from "@/components/Header";
import { Footer } from "@/components/Footer";
import { Reveal } from "@/components/Reveal";
import { Sprite } from "@/components/Icons";
import { WalletProvider } from "@/components/Wallet";
import { SITE } from "@/lib/site";

export const metadata: Metadata = {
  title: { default: SITE.title, template: "%s | Helm" },
  description: SITE.description,
  metadataBase: new URL(SITE.url),
  openGraph: { title: SITE.title, description: SITE.description, siteName: SITE.name, type: "website", images: [{ url: "/og.png?v=2", width: 1200, height: 630, alt: "Helm" }] },
  twitter: { card: "summary_large_image", title: SITE.title, description: SITE.description, images: ["/og.png?v=2"] },
  manifest: "/manifest.webmanifest",
};

export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#F6F4EE" };

// set before paint so the chosen theme never flashes the other one. Sections are only held back for their rise (the
// "js" class) when the page is really being shown and the browser can report what scrolls into view.
const PREPAINT = `(function(){var d=document.documentElement;try{var t=localStorage.getItem('helm-theme');if(t==='dark'||t==='light')d.setAttribute('data-theme',t);}catch(e){}if('IntersectionObserver' in window&&document.visibilityState==='visible'&&!(window.matchMedia&&matchMedia('(prefers-reduced-motion: reduce)').matches))d.classList.add('js');})();`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" data-theme="light" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: PREPAINT }} />
        <meta name="theme-color" media="(prefers-color-scheme: dark)" content="#08131D" />
      </head>
      <body>
        <Sprite />
        <WalletProvider>
          <Header />
          <main id="top">{children}</main>
          <Footer />
          <Reveal />
        </WalletProvider>
      </body>
    </html>
  );
}
