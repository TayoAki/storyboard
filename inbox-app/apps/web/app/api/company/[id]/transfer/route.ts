import { transferCompany } from "@app/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { devAccessDenied } from "@/lib/account";
import { companyCaller, companyCommand } from "@/lib/company";
import { needsConfirmation } from "@/lib/security/person";

const schema = z.object({ userId: z.string().min(1).max(100) }).strict();
/** Hand the company to somebody else in it. Only they can give it back, so a fresh sign-in is asked for. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const caller = await companyCaller(params);
  if (caller instanceof NextResponse) return caller;
  const unconfirmed = await needsConfirmation(caller);
  if (unconfirmed) return unconfirmed;
  return companyCommand(request, params, schema, "Choose the new owner.", ({ db, by }, { userId }) => transferCompany(db, by, userId), "company_handed_over");
}
