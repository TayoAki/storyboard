import { changeCompanyRole, removeFromCompany } from "@app/db";
import { z } from "zod";
import { devAccessDenied } from "@/lib/account";
import { companyCommand } from "@/lib/company";

type Params = { params: Promise<{ id: string; personId: string }> };
const schema = z.object({ role: z.enum(["admin", "member"]) }).strict();

/** Make somebody an admin of the company, or a member again. */
export async function PATCH(request: Request, { params }: Params) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const { personId } = await params;
  return companyCommand(request, params, schema, "Choose admin or member.", ({ db, by }, { role }) => changeCompanyRole(db, by, personId, role));
}

/** Take somebody out of the company and all its mailboxes. */
export async function DELETE(request: Request, { params }: Params) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const { personId } = await params;
  return companyCommand(request, params, z.unknown(), "Try again.", ({ db, by }) => removeFromCompany(db, by, personId), "company_person_removed");
}
