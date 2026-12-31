import { getDb, listTaskTemplates } from "@app/db";
import { NextResponse } from "next/server";
import { devAccessDenied, requireAccount } from "@/lib/account";

/** The user's task templates, as choices for a rule. */
export async function GET() {
  const denied = devAccessDenied();
  if (denied) return denied;
  const { id } = await requireAccount();
  return NextResponse.json({ choices: (await listTaskTemplates(getDb(), id)).map((template) => ({ value: template.id, label: template.name })) });
}
