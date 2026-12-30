import { guarded } from "@/lib/http";
import { searchPexels } from "@/lib/stock/pexels";
import { rateLimit } from "@/lib/auth";
export const GET = (req: Request) => guarded(req, "editor", async who => {
  rateLimit(`stock:${who.id}`, 20);
  const q = new URL(req.url).searchParams;
  // Download links stay on the server; the client selects by id.
  return (await searchPexels(q.get("q"), q.get("kind"))).map(({ download, ...c }) => c);
});
