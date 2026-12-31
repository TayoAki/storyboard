import { findOrCreateUserByIdentity, getDb, recordAudit } from "@app/db";
import type { NextRequest } from "next/server";
import { CALLBACK_PATH, completeAuthorization, googleConfig, OAUTH_COOKIE } from "@/lib/auth/google";
import { redirectTo, startSession } from "@/lib/auth/session";

export const dynamic = "force-dynamic";

/** The return from Google. On any doubt the person lands back on the sign-in screen with a plain reason; nothing is created. */
export async function GET(request: NextRequest) {
  const config = googleConfig();
  const back = (error: string) => {
    const response = redirectTo(`/login?error=${error}`);
    response.cookies.set(OAUTH_COOKIE, "", { path: CALLBACK_PATH, maxAge: 0 });
    return response;
  };
  if (!config) return back("google_unavailable");

  const query = request.nextUrl.searchParams;
  const result = await completeAuthorization(config, {
    code: query.get("code"), state: query.get("state"), error: query.get("error"),
    cookie: request.cookies.get(OAUTH_COOKIE)?.value ?? null, requestOrigin: request.nextUrl.origin,
  });
  if (!result.ok) {
    await recordAudit(getDb(), { userId: null, kind: "sign_in_refused", detail: { method: "google", reason: result.reason, detail: result.detail } });
    return back(`google_${result.reason}`);
  }

  const user = await findOrCreateUserByIdentity(getDb(), { provider: "google", subject: result.identity.subject, email: result.identity.email, name: result.identity.name });
  if (!user) {
    await recordAudit(getDb(), { userId: null, kind: "sign_in_refused", detail: { method: "google", reason: "taken", detail: "the address belongs to a user with another Google identity" } });
    return back("google_taken");
  }
  const response = redirectTo(result.next);
  response.cookies.set(OAUTH_COOKIE, "", { path: CALLBACK_PATH, maxAge: 0 });
  await startSession(request, response, { userId: user.id, method: "google" });
  return response;
}
