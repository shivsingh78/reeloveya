"use client";
import Link from "next/link";
import { Plus } from "lucide-react";
import { Badge, Empty, Loading, Title, useData } from "@/components/ui";

export default function Overview() {
  const { data, error } = useData();
  if (!data) return <Loading error={error} />;
  const demo = data.insights.filter(i => i.origin === "demo").length;
  const count = (status: string) => data.scripts.filter(s => s.status === status).length;
  const done = data.renders.filter(r => r.status === "completed").length;
  const stages = [
    ["Trends observed", data.insights.length, demo ? `Includes ${demo} synthetic demo entries` : "Entered or imported by you", "/trends", false],
    ["Scripts in draft", count("DRAFT"), "Editable, not yet submitted", "/studio", false],
    ["Awaiting approval", count("IN_REVIEW"), "Nothing renders until you approve", "/studio", true],
    ["Approved", count("APPROVED"), "Ready to render", "/studio", false],
    ["Videos generated", done, "Real files on this computer", "/projects", false],
  ] as const;
  return (
    <>
      <Title title="Overview" sub="Every Reel moves left to right, and stops at the approval gate.">
        <Link href="/studio" className="btn btn-primary"><Plus size={16} aria-hidden />Create video</Link>
      </Title>
      <ol className="line">
        {stages.map(([label, n, note, href, gate]) => (
          <li key={label} className={`stage ${gate ? "gate" : ""}`}>
            <span className="min-w-12 font-display text-4xl font-semibold tabular-nums">{n}</span>
            <span><Link href={href} className="font-medium hover:underline">{label}</Link><span className="mt-1 block text-xs text-mute">{note}</span></span>
          </li>
        ))}
      </ol>
      <div className="mt-6 grid gap-4 lg:grid-cols-3">
        <section className="min-w-0 lg:col-span-2">
          <h2 className="mb-3 font-medium">Recent activity</h2>
          {data.activity.length === 0 ? <Empty>Nothing yet. Start with a trend or a topic.</Empty> : (
            <ul className="card divide-y divide-line !py-1">
              {data.activity.slice(0, 8).map(a => (
                <li key={a.id} className="flex justify-between gap-4 py-3 text-sm"><span className="min-w-0 break-words">{a.text}</span>
                  <time className="shrink-0 text-mute">{new Date(a.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</time></li>
              ))}
            </ul>
          )}
        </section>
        <section className="min-w-0">
          <h2 className="mb-3 font-medium">Monitored profiles: {data.profiles.length + data.demoProfiles.length}</h2>
          <ul className="card space-y-3 text-sm">
            {data.profiles.map(p => <li key={`${p.username}-${p.synthetic}`} className="flex justify-between gap-2"><span className="min-w-0 truncate">@{p.username} <span className="text-mute">{p.followers?.toLocaleString() ?? "unknown"} followers</span></span><Badge tone={p.synthetic ? "demo" : undefined}>{p.synthetic ? "Synthetic import" : "Imported"}</Badge></li>)}
            {data.demoProfiles.map(p => <li key={p} className="flex justify-between"><span>{p}</span><Badge tone="demo">Demo, not connected</Badge></li>)}
          </ul>
        </section>
      </div>
    </>
  );
}
