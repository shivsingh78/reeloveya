"use client";
import { usePathname } from "next/navigation";
import { Nav } from "./nav";

/** The editor uses the whole window, with the menu as a narrow strip. Every other page keeps its margins. */
export function Shell({ children }: { children: React.ReactNode }) {
  const wide = /^\/editor\/(?!batches(\/|$)|clients(\/|$))[^/]+\/?$/.test(usePathname());
  return <><Nav narrow={wide} />{wide ? <main className="pb-20 md:ml-14 md:pb-0">{children}</main> : <main className="px-4 pb-24 pt-6 md:ml-60 md:px-8 md:pb-10"><div className="mx-auto max-w-6xl">{children}</div></main>}</>;
}
