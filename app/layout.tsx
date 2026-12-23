import type { Metadata } from "next";
import "./globals.css";
import SiteFooter from "./site-footer";

export const metadata: Metadata = {
  title: "KAZAMA AI",
  description: "Studio kreatif AI KAZAMA",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="id">
      <body>
        <div className="app-frame">{children}</div>
        <SiteFooter />
      </body>
    </html>
  );
}
