import { ensureCategories, getDb, listCategories } from "@app/db";
import { NextResponse } from "next/server";
import { devAccessDenied, requireAccount } from "@/lib/account";

/** The user's sender categories, as choices for a rule. A rule stores the name; a rename is carried into every rule. */
export async function GET() {
  const denied = devAccessDenied();
  if (denied) return denied;
  const { id } = await requireAccount();
  await ensureCategories(getDb(), id);
  return NextResponse.json({ choices: (await listCategories(getDb(), id)).map(({ name }) => ({ value: name, label: name })) });
}
