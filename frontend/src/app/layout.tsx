import type { Metadata } from "next";
import "./globals.css";
import Header from "@/components/Header";
import Footer from "@/components/Footer";

export const metadata: Metadata = {
  title: {
    default: "MSP Tech Club - Capital University",
    template: "%s | MSP Tech Club",
  },
  description:
    "MSP Tech Club at Capital University. A community dedicated to empowering students through technology, innovation, and leadership.",
  icons: { icon: "/images/logo.png", apple: "/images/logo.png" },
  openGraph: {
    title: "MSP Tech Club - Capital University",
    description:
      "We don't just teach technology; we build the next generation of leaders and innovators at Capital University.",
    images: ["/images/hero-bg.jpeg"],
  },
};

/** Runs before first paint so a dark page never flashes white. */
const THEME_SCRIPT = `(function(){try{var c=localStorage.getItem('msp_theme');var d=c==='dark'||(c!=='light'&&window.matchMedia('(prefers-color-scheme: dark)').matches);document.documentElement.dataset.theme=d?'dark':'light'}catch(e){}})()`;

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
      </head>
      <body className="antialiased">
        <div className="min-h-screen flex flex-col">
          <Header />
          <main className="flex-grow">{children}</main>
          <Footer />
        </div>
      </body>
    </html>
  );
}
