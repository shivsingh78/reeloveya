"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Clapperboard, LayoutDashboard, PenLine, Scissors, Settings, TrendingUp } from "lucide-react";

const items = [
  ["/", "Overview", LayoutDashboard], ["/trends", "Discover Trends", TrendingUp], ["/studio", "Content Studio", PenLine],
  ["/projects", "Video Projects", Clapperboard], ["/editor", "Video Editor", Scissors], ["/settings", "Settings", Settings],
] as const;

export function Nav({ narrow = false }: { narrow?: boolean }) {
  const path = usePathname();
  return (
    <nav aria-label="Main" className={`fixed inset-x-0 bottom-0 z-40 border-t border-line bg-panel md:inset-y-0 md:right-auto md:border-r md:border-t-0 ${narrow ? "md:w-14 md:p-2" : "md:w-60 md:p-4"}`}>
      <div className={`mb-8 hidden px-2 ${narrow ? "" : "md:block"}`}>
        <p className="text-lg font-semibold tracking-tight">Reel<span className="text-accent">oveya</span></p>
        <p className="text-xs text-mute">MadQuick internal studio</p>
      </div>
      <ul className="flex justify-around md:block md:space-y-1">
        {items.map(([href, label, Icon]) => {
          const on = href === "/" ? path === "/" : path.startsWith(href);
          return (
            <li key={href} className="flex-1 md:flex-none">
              <Link href={href} title={narrow ? label : undefined} aria-current={on ? "page" : undefined}
                className={`flex flex-col items-center gap-1 py-2 text-[11px] md:flex-row md:gap-3 md:rounded-lg md:px-3 md:text-sm ${narrow ? "md:justify-center" : ""} ${on ? "text-fg md:bg-raise" : "text-mute hover:text-fg"}`}>
                <Icon size={18} className={on ? "text-accent" : ""} aria-hidden />
                <span className={`text-center ${narrow ? "md:sr-only" : ""}`}>{label.replace("Discover ", "").replace("Content ", "").replace("Video ", "")}</span>
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
