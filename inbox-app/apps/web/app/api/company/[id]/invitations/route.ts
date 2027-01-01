import { inviteToCompany } from "@app/db";
import { z } from "zod";
import { devAccessDenied } from "@/lib/account";
import { companyCommand } from "@/lib/company";

const schema = z.object({ role: z.enum(["admin", "member"]), email: z.union([z.string().trim().email().max(254), z.literal("")]).nullish() }).strict();
/** Make an invitation. The answer is the only time the link's secret is sent. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = devAccessDenied();
  if (denied) return denied;
  return companyCommand(request, params, schema, "Choose a role and a valid address, or none.", ({ db, by }, input) => inviteToCompany(db, { ...by, ...input }));
}
