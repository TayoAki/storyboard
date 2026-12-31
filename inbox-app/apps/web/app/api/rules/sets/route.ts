import { createRuleSet, getDb, listRuleSets } from "@app/db";
import { NextResponse } from "next/server";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { ruleChange } from "@/lib/rule-refusal";
import { managedRefusal } from "../shared";
import { readSet, setNameTaken, unknownRule } from "./shared";

/** The account's rule sets, each with its rules and whether it is on right now. */
export async function GET() {
  const denied = devAccessDenied();
  if (denied) return denied;
  return NextResponse.json(await listRuleSets(getDb(), (await requireAccount()).id));
}

export const POST = ruleChange(async (request: Request) => {
  const denied = devAccessDenied();
  if (denied) return denied;
  const read = await readSet(request);
  if ("refused" in read) return read.refused;
  const account = await requireAccount();
  // The app's own rules are switched on their own screens; a set would silently overrule them.
  const managed = managedRefusal(account.id, read.set.ruleIds);
  if (managed) return managed;
  try {
    const id = await createRuleSet(getDb(), account.id, read.set);
    return id === "unknown_rule" ? unknownRule() : NextResponse.json({ ok: true, id });
  } catch (error: any) {
    if (error?.code === "23505") return setNameTaken();
    throw error;
  }
});
