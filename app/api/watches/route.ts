import { guarded } from "@/lib/http";
import { addWatch } from "@/lib/apify/watch";
export const POST = (req: Request) => guarded(req, "approver", async who => {
  const body = await req.json();
  return addWatch(body.url, body.intervalHours, who.email);
});
