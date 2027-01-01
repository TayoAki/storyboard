import { recordAudit, selectCompany, startCompany } from "@app/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { devAccessDenied } from "@/lib/account";
import { requirePerson } from "@/lib/security/person";
import { answer, readBody } from "../team/shared";

const schema = z.object({ name: z.string().max(200) }).strict();

/** Start another company, for work that is paid for separately. This browser looks at it from then on. */
export async function POST(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const person = await requirePerson();
  if (person instanceof NextResponse) return person;
  const body = await readBody(request, schema, "Give the company a name.");
  if (body.refused) return body.refused;
  const made = await startCompany(person.db, person.userId, body.data.name);
  if (made.ok) {
    await selectCompany(person.db, { sessionId: person.session.id, userId: person.userId, companyId: made.id });
    await recordAudit(person.db, { userId: person.userId, kind: "company_created", detail: { company: body.data.name.trim() } });
  }
  return answer(made);
}
