import { timingSafeEqual } from "node:crypto";
import { assertHost, handle } from "@/lib/http";
import { needDesktop, ownerSession } from "@/lib/desktop/setup";
import { AppError } from "@/lib/store";
export const dynamic = "force-dynamic";
/** For the program that started this server, and nobody else: it alone knows the secret of this start. */
export const POST = (req: Request) => handle(async () => {
  needDesktop(); assertHost(req);
  const given = Buffer.from(req.headers.get("x-reeloveya-start") ?? ""), known = Buffer.from(process.env.REELOVEYA_START_SECRET ?? "");
  if (known.length < 32 || given.length !== known.length || !timingSafeEqual(given, known)) throw new AppError("Not allowed", 403);
  return { session: await ownerSession() };
});
