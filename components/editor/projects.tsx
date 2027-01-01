"use client";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Plus, X } from "lucide-react";

const KEY = "reeloveya.open", CHANGED = "reeloveya-open";
interface Open { id: string; name: string }
const read = (): Open[] => { try { const l = JSON.parse(localStorage.getItem(KEY) ?? "[]"); return Array.isArray(l) ? l.filter(p => typeof p?.id === "string" && typeof p?.name === "string").slice(0, 8) : []; } catch { return []; } };
const write = (l: Open[]) => { try { localStorage.setItem(KEY, JSON.stringify(l)); } catch {} window.dispatchEvent(new Event(CHANGED)); };
/** Remembers a project as open. The oldest of more than eight gives way. */
export const opened = (id: string, name: string) => { const l = read(), old = l.find(p => p.id === id); if (old?.name === name) return; write(old ? l.map(p => p === old ? { id, name } : p) : [...l, { id, name }].slice(-8)); };

/** The projects somebody is working on, one click apart. Shown from the second one on. */
export function OpenProjects() {
  const { id } = useParams<{ id: string }>(), router = useRouter(), [list, setList] = useState<Open[]>([]);
  useEffect(() => { const f = () => setList(read()); f(); window.addEventListener(CHANGED, f); window.addEventListener("storage", f); return () => { window.removeEventListener(CHANGED, f); window.removeEventListener("storage", f); }; }, []);
  if (list.length < 2) return null;
  const close = (p: Open) => { const i = list.indexOf(p), rest = list.filter(x => x !== p); write(rest); if (p.id === id) router.push(`/editor/${(rest[i] ?? rest.at(-1))!.id}`); };
  return (
    <nav aria-label="Open projects" className="flex shrink-0 overflow-x-auto border-b border-line bg-bg">
      {list.map(p => <span key={p.id} className={`flex min-w-0 max-w-52 shrink-0 items-center border-r border-line text-xs ${p.id === id ? "bg-panel" : "text-mute"}`}><Link href={`/editor/${p.id}`} aria-current={p.id === id ? "page" : undefined} className="truncate py-1.5 pl-3 hover:text-fg">{p.name}</Link><button type="button" aria-label={`Close ${p.name}`} className="tool" onClick={() => close(p)}><X size={12} /></button></span>)}
      <Link href="/editor" aria-label="Open another project" className="tool"><Plus size={14} /></Link>
    </nav>
  );
}
