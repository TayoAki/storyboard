import { acceptInvitation, getDb, recordAudit, selectMailbox } from "@app/db";
import { z } from "zod";
import { currentSession, devAccessDenied, notSignedIn } from "@/lib/account";
import { answer, readBody } from "../../shared";

const schema = z.object({ token: z.string().max(100) });

/** Join a team with the secret from an invitation link, and switch this browser to its mailbox. Works for someone who has no mailbox yet. */
export async function POST(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const session = await currentSession();
  if (!session) return notSignedIn();
  const body = await readBody(request, schema, "Open the invitation link again.");
  if (body.refused) return body.refused;
  const db = getDb();
  const result = await acceptInvitation(db, body.data.token, session.user);
  if (result.ok) {
    await selectMailbox(db, { sessionId: session.id, userId: session.user.id, mailboxId: result.mailboxId });
    await recordAudit(db, { userId: session.user.id, kind: "team_joined", detail: { mailboxId: result.mailboxId } });
  }
  return answer(result);
}
