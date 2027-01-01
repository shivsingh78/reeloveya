import "@fontsource-variable/bricolage-grotesque";
import "@fontsource-variable/instrument-sans";
import "@fontsource/noto-sans-devanagari/500.css";
import "./globals.css";
import { Shell } from "@/components/shell";

export const metadata = { title: "Reeloveya", description: "Internal AI creator studio prototype" };

export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en"><body>
      <Shell>{children}</Shell>
    </body></html>
  );
}
