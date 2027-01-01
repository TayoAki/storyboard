import { appsFromEnv, finishApp, getDb, selectMailbox } from "@app/db";
import { currentSession, devAccessDenied } from "@/lib/account";
import { loginPath } from "@/lib/auth/policy";
import { redirectTo } from "@/lib/auth/session";

export const dynamic = "force-dynamic";

/** Where Composio sends the browser after its sign-in page. Nothing in the address is believed but which attempt it was; see finishApp. */
export async function GET(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const session = await currentSession();
  if (!session) return redirectTo(loginPath("/apps"));
  const client = appsFromEnv();
  if (!client) return redirectTo("/apps");
  const done = await finishApp(getDb(), client, { attemptId: new URL(request.url).searchParams.get("attempt"), userId: session.user.id });
  if (!done.ok) return redirectTo(`${done.app ? `/apps/${encodeURIComponent(done.app)}` : "/apps"}?problem=${encodeURIComponent(done.error.slice(0, 200))}`);
  await selectMailbox(getDb(), { sessionId: session.id, userId: session.user.id, mailboxId: done.accountId });
  return redirectTo(`/apps/${encodeURIComponent(done.app)}?account=${encodeURIComponent(done.connectionId)}`);
}
