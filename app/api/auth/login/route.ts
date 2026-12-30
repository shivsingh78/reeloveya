import { assertHost, failure, json } from "@/lib/http";
import { COOKIE, createSession, login, SESSION_HOURS } from "@/lib/auth";
export async function POST(req: Request) {
  try {
    assertHost(req);
    const body = await req.json();
    const user = await login(body.email, body.password);
    const res = json({ email: user.email, role: user.role });
    res.cookies.set(COOKIE, createSession(user), { httpOnly: true, sameSite: "strict", secure: new URL(req.url).protocol === "https:", path: "/", maxAge: SESSION_HOURS * 3600 });
    return res;
  } catch (e) { return failure(e); }
}
