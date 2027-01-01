import { claimSlackInstall, finishAtSlack, getDb, memberAccess, saveSlackInstall, slackApp } from "@app/db";
import type { NextRequest } from "next/server";
import { currentSession, devAccessDenied } from "@/lib/account";
import { loginPath } from "@/lib/auth/policy";
import { redirectTo as to } from "@/lib/auth/session";

export const dynamic = "force-dynamic";
const back = (result: string) => to(`/channels/slack?slack=${result}`);

/** Where Slack sends the browser back. What came back must be what this signed-in person left with, and works once. */
export async function GET(request: NextRequest) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const session = await currentSession();
  if (!session) return to(loginPath("/channels/slack"));
  const app = slackApp();
  if (!app) return back("unavailable");
  const query = new URL(request.url).searchParams;
  const db = getDb();
  const who = await claimSlackInstall(db, (query.get("state") ?? "").slice(0, 200), session.user.id);
  if (!who || !(await memberAccess(db, who.userId, who.mailboxId))) return back("expired");
  const code = query.get("code");
  if (!code || code.length > 500) return back("declined");
  const done = await finishAtSlack(app, code);
  if (!done.ok) {
    console.error("[slack] connecting", done.error);
    return back("failed");
  }
  await saveSlackInstall(db, done.install, who);
  return back("done");
}
