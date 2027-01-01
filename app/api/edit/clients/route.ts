import { guarded } from "@/lib/http";
import { createClient, listClients } from "@/lib/edit/memory";
export const dynamic = "force-dynamic";
export const GET = (req: Request) => guarded(req, "editor", who => listClients(who));
export const POST = (req: Request) => guarded(req, "editor", async who => createClient(who, await req.json()));
