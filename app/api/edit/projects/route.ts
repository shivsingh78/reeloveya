import { guarded } from "@/lib/http";
import { createProject, listProjects } from "@/lib/edit/service";
export const dynamic = "force-dynamic";
export const GET = (req: Request) => guarded(req, "editor", who => listProjects(who));
export const POST = (req: Request) => guarded(req, "editor", async who => createProject(who, await req.json()));
