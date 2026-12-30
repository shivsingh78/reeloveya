const words = (s: string) => s.toLowerCase().normalize("NFKC").replace(/[^\p{L}\p{M}\p{N}\s]/gu, " ").split(/\s+/).filter(Boolean);
/** True when generated text reuses 6 consecutive words, or a whole short source line. */
export function copiesSource(generated: string[], sources: string[], run = 6) {
  const out = ` ${generated.map(g => words(g).join(" ")).join(" | ")} `;
  return sources.some(source => {
    const w = words(source);
    if (w.length < 4) return false;
    if (w.length <= run) return out.includes(` ${w.join(" ")} `);
    return w.slice(0, w.length - run + 1).some((_, i) => out.includes(` ${w.slice(i, i + run).join(" ")} `));
  });
}
