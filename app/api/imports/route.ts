import { guarded } from "@/lib/http";
import { startImport } from "@/lib/apify/imports";
export const POST = (req: Request) => guarded(req, "editor", async () => (await startImport((await req.json()).url)).job);
