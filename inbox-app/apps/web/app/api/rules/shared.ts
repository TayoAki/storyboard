import { asRuleActor, getDb, managedRule, type Db } from "@app/db";
import { NextResponse } from "next/server";
import { currentUser, NotSignedInError } from "@/lib/account";

/**
 * The database for changing rules: every change made through it is written to
 * the rule's history under the signed-in person's name. A body with
 * `via: "assistant"` is a suggestion of the assistant that this person
 * confirmed, and is recorded as such.
 */
export async function rulesDb(body?: unknown): Promise<Db> {
  const user = await currentUser();
  if (!user) throw new NotSignedInError();
  const assistant = typeof body === "object" && body !== null && (body as { via?: unknown }).via === "assistant";
  return asRuleActor(getDb(), { kind: assistant ? "assistant" : "person", label: user.name?.trim() || user.email });
}

export const nameTaken = () => NextResponse.json({ error: "A rule with that name already exists. Choose another name." }, { status: 409 });
/** A 409 for a rule the app keeps (blocked senders, the cold-email filter), or null for any other rule. */
export function managedRefusal(accountId: string, ruleIds: string | string[]): NextResponse | null {
  const managed = [ruleIds].flat().map((id) => managedRule(accountId, id)).find(Boolean);
  return managed ? NextResponse.json({ error: `The app keeps this rule for you. Change it on the ${managed.screen} screen instead.` }, { status: 409 }) : null;
}
