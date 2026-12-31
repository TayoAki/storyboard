import { deleteAccountData, getDb } from "@app/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { confirmFirst } from "@/lib/security/person";

/** The words the user must type. Shown on the settings screen; checked here so the API cannot be called by accident either. */
const PHRASE = "delete my data";
const schema = z.object({ confirm: z.string() });

/** Remove everything stored for the current account except the mailbox connection itself. */
export async function POST(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success || parsed.data.confirm.trim().toLowerCase() !== PHRASE) {
    return NextResponse.json({ error: `Type “${PHRASE}” to confirm.` }, { status: 400 });
  }
  const unconfirmed = await confirmFirst();
  if (unconfirmed) return unconfirmed;
  const account = await requireAccount();
  const result = await deleteAccountData(getDb(), account.id);
  return NextResponse.json({ ok: true, ...result });
}
