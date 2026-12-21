import type { Metadata } from "next";
import { Inter } from "next/font/google";
import "./globals.css";

const inter = Inter({
  subsets: ["latin"],
  variable: "--font-inter",
  display: "swap",
});

const themeBoot = `(function(){try{if(localStorage.getItem("bmp-theme")==="dark"){document.documentElement.classList.add("dark")}}catch(e){}})()`;

const productName = "Bake More SEO";
const description = "Bake More SEO for the Bake More Pies agency: projects, research, audits, and spend.";

export const metadata: Metadata = {
  applicationName: productName,
  title: { default: productName, template: `%s · ${productName}` },
  description,
  manifest: "/manifest.webmanifest",
  openGraph: {
    title: productName,
    description,
    siteName: productName,
    type: "website",
  },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={inter.variable} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeBoot }} />
      </head>
      <body className="font-sans antialiased">{children}</body>
    </html>
  );
}
