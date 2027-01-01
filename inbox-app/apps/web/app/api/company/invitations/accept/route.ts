import { acceptCompanyInvitation, getDb, recordAudit, selectCompany } from "@app/db";
import { z } from "zod";
import { currentSession, devAccessDenied, notSignedIn } from "@/lib/account";
import { answer, readBody } from "../../../team/shared";

const schema = z.object({ token: z.string().max(100) }).strict();

/** Join a company with the secret from an invitation link. Nobody's mail is opened by it. */
export async function POST(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const session = await currentSession();
  if (!session) return notSignedIn();
  const body = await readBody(request, schema, "Open the invitation link again.");
  if (body.refused) return body.refused;
  const db = getDb();
  const result = await acceptCompanyInvitation(db, body.data.token, session.user);
  if (result.ok) {
    await selectCompany(db, { sessionId: session.id, userId: session.user.id, companyId: result.companyId });
    await recordAudit(db, { userId: session.user.id, kind: "company_joined" });
  }
  return answer(result);
}
