import { currentCompany, getDb, selectMailbox } from "@app/db";
import type { NextRequest } from "next/server";
import { currentSession, devAccessDenied } from "@/lib/account";
import { loginPath } from "@/lib/auth/policy";
import { redirectTo as to } from "@/lib/auth/session";
import { connectorFromEnv } from "@/lib/connect/composio";
import { ensureNotices } from "@/lib/connect/notices";
import { completeConnection } from "@/lib/connect/flow";

export const dynamic = "force-dynamic";

/**
 * Where Composio sends the browser after its sign-in page. The person must
 * still be signed in here, and the return is checked against the attempt we
 * recorded (see lib/connect/flow.ts) before anything is saved.
 */
export async function GET(request: NextRequest) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const session = await currentSession();
  if (!session) return to(loginPath("/accounts"));
  const connector = connectorFromEnv();
  if (!connector) return to("/accounts?connect=unavailable");

  const query = new URL(request.url).searchParams;
  const outcome = await completeConnection(getDb(), connector, {
    prepare: () => ensureNotices(), userId: session.user.id, companyId: (await currentCompany(getDb(), session))?.id, attemptId: query.get("attempt"), status: query.get("status"), connectedAccountId: query.get("connected_account_id"),
  });
  if (!outcome.ok) return to(`/accounts?connect=${outcome.reason}`);
  await selectMailbox(getDb(), { sessionId: session.id, userId: session.user.id, mailboxId: outcome.mailboxId });
  return to(`/accounts?connect=${outcome.warning ? "no_trigger" : "done"}`);
}
