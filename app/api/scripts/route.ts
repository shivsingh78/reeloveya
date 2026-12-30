import { guarded } from "@/lib/http";
import { createScript } from "@/lib/scripts";
import { rateLimit } from "@/lib/auth";
export const POST = (req: Request) => guarded(req, "editor", async who => {
  rateLimit(`generate:${who.id}`, 15);
  return createScript(await req.json());
});
