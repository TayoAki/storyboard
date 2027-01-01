import { renameCompany } from "@app/db";
import { z } from "zod";
import { devAccessDenied } from "@/lib/account";
import { companyCommand } from "@/lib/company";

const schema = z.object({ name: z.string().max(200) }).strict();
/** Rename it. */
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = devAccessDenied();
  if (denied) return denied;
  return companyCommand(request, params, schema, "Type a name.", ({ db, by }, { name }) => renameCompany(db, by, name));
}
