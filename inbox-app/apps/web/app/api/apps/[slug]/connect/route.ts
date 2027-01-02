import { APP_BACKS, appsFromEnv, getDb, startApp } from "@app/db";
import { z } from "zod";
import { devAccessDenied, requireMember } from "@/lib/account";
import { appOriginFromEnv } from "@/lib/auth/policy";
import { answer, NOT_UNDERSTOOD, readBody, refused } from "../../../tools/_lib";

const schema = z.object({ again: z.string().max(100).optional(), back: z.enum(APP_BACKS).optional() }).strict();

/** Start connecting an app: answers with the page where the person signs in, or with the connection when there is nothing to sign in to. */
export async function POST(request: Request, { params }: { params: Promise<{ slug: string }> }) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const body = await readBody(request, schema);
  if (!body) return refused(NOT_UNDERSTOOD);
  const { account, user } = await requireMember();
  const client = appsFromEnv();
  if (!client) return refused("Apps are not set up on this server (COMPOSIO_API_KEY is missing).", 503);
  // The return address comes from the server's settings in production, never from a request header.
  const origin = appOriginFromEnv() ?? (process.env.NODE_ENV === "production" ? null : new URL(request.url).origin);
  if (!origin) return refused("Apps are not set up on this server (APP_URL is missing).", 503);
  return answer(await startApp(getDb(), client, { accountId: account.id, userId: user.id, slug: (await params).slug, origin, again: body.again, back: body.back }));
}
