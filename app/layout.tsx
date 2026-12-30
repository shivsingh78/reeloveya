import "@fontsource-variable/bricolage-grotesque";
import "@fontsource-variable/instrument-sans";
import "@fontsource/noto-sans-devanagari/500.css";
import "./globals.css";
import { Nav } from "@/components/nav";

export const metadata = { title: "Reeloveya", description: "Internal AI creator studio prototype" };

export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en"><body>
      <Nav />
      <main className="px-4 pb-24 pt-6 md:ml-60 md:px-8 md:pb-10"><div className="mx-auto max-w-6xl">{children}</div></main>
    </body></html>
  );
}
