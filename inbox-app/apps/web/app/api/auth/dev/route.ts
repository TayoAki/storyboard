import { findOrCreateUserByEmail, getDb } from "@app/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { signInMethod } from "@/lib/auth/methods";
import { safeNextPath } from "@/lib/auth/policy";
import { startSession } from "@/lib/auth/session";

const schema = z.object({
  email: z.string().trim().email().max(254),
  name: z.string().trim().max(100).optional(),
  next: z.string().max(2000).optional(),
});

/**
 * Development sign-in: become the user with this address (created if new),
 * with no password. Exists only outside production or with ALLOW_DEV_LOGIN=1;
 * otherwise this address answers "not found" whatever the request says.
 */
export async function POST(request: Request) {
  if (!signInMethod("dev").available()) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Enter a valid email address." }, { status: 400 });
  const user = await findOrCreateUserByEmail(getDb(), parsed.data.email, parsed.data.name);
  const response = NextResponse.json({ ok: true, next: safeNextPath(parsed.data.next), created: user.created });
  await startSession(request, response, { userId: user.id, method: "dev" });
  return response;
}
