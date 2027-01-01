import { fileThread, getDb, getFiling, listTaskProjects, taskClock } from "@app/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { mailError } from "../../mail/_lib";
import { answer, readBody, refuse } from "../../tasks/shared";

export const dynamic = "force-dynamic";

/** Which project one conversation is in, and the projects it could be in. */
export async function GET(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const threadId = new URL(request.url).searchParams.get("thread") ?? "";
  if (!threadId || threadId.length > 300) return refuse(400, "Say which conversation.");
  const account = await requireAccount();
  const db = getDb();
  const [filing, projects] = await Promise.all([getFiling(db, account.id, threadId), listTaskProjects(db, account.id, (await taskClock(db, account.id)).today)]);
  return NextResponse.json({ filing, projects: projects.filter((project) => !project.archived).map(({ id, name, color }) => ({ id, name, color })) }, { headers: { "cache-control": "no-store" } });
}

const schema = z.strictObject({ threadId: z.string().min(1).max(300), projectId: z.string().max(100).nullable(), forget: z.boolean().optional() });
/** Put a conversation in a project, or in none. The person's own choice: the AI leaves it alone from then on. */
export async function PUT(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const account = await requireAccount();
  const body = await readBody(request, schema);
  if (!body.ok) return body.response;
  const { threadId, projectId, forget } = body.data;
  try {
    return answer(await fileThread(getDb(), account, threadId, projectId, { forget }));
  } catch (error) {
    return mailError(error);
  }
}
