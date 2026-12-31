import { NextRequest, NextResponse } from "next/server";
// Local prototype has no login: block cross-site writes to the API.
export function middleware(req: NextRequest) {
  const origin = req.headers.get("origin");
  if (req.method !== "GET" && origin && new URL(origin).host !== req.headers.get("host"))
    return NextResponse.json({ error: "Cross-origin request blocked" }, { status: 403 });
  return NextResponse.next();
}
// Footage uploads are excluded: middleware would buffer and truncate large bodies. That route checks the origin itself.
export const config = { matcher: ["/api/((?!edit/upload/).*)"] };
