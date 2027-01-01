import { callSlackApi, getDb, leaveSlack, mailboxHas, newSlackCode, slackApp, slackInstallUrl, startSlackInstall, useSlackMailbox } from "@app/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { devAccessDenied, requireMember } from "@/lib/account";

const team = z.string().min(1).max(40);
const schema = z.discriminatedUnion("action", [z.strictObject({ action: z.literal("add") }), z.strictObject({ action: z.literal("code") }), z.strictObject({ action: z.literal("mailbox"), teamId: team })]);
const no = (status: number, error: string) => NextResponse.json({ error }, { status });

/** The way to Slack, a code to send to the bot there, or another mailbox for it to talk about: the one in use. */
export async function POST(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const body = schema.safeParse(await request.json().catch(() => null));
  if (!body.success) return no(400, "That request was not understood.");
  const { account, user } = await requireMember();
  const app = slackApp();
  if (!app) return no(503, "Slack is not set up on this server yet.");
  const db = getDb();
  if (!(await mailboxHas(db, account.id, "chat"))) return no(402, "Your plan does not include Slack.");
  const who = { userId: user.id, mailboxId: account.id };
  if (body.data.action === "add") return NextResponse.json({ ok: true, url: slackInstallUrl(app, await startSlackInstall(db, who)) });
  if (body.data.action === "code") return NextResponse.json({ ok: true, ...(await newSlackCode(db, who)) });
  return (await useSlackMailbox(db, body.data.teamId, who)) ? NextResponse.json({ ok: true }) : no(404, "That connection was not found.");
}

/** Disconnect this person. When they were the last one in the workspace, the bot's access is given back to Slack too. */
export async function DELETE(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const body = z.strictObject({ teamId: team }).safeParse(await request.json().catch(() => null));
  if (!body.success) return no(400, "That request was not understood.");
  const { user } = await requireMember();
  const left = await leaveSlack(getDb(), body.data.teamId, user.id);
  if (!left.ok) return no(404, "That connection was not found.");
  if (left.token) await callSlackApi(left.token, "auth.revoke");
  return NextResponse.json({ ok: true });
}
