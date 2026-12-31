import { deleteRuleSet, getDb, getRuleSet, setRuleSetEnabled, updateRuleSet } from "@app/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { ruleChange } from "@/lib/rule-refusal";
import { managedRefusal } from "../../shared";
import { readSet, setNameTaken, setNotFound, unknownRule } from "../shared";

type Ctx = { params: Promise<{ id: string }> };

export async function GET(_request: Request, { params }: Ctx) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const set = await getRuleSet(getDb(), (await requireAccount()).id, (await params).id);
  return set ? NextResponse.json({ set }) : setNotFound();
}

/** Replace the set: its name, schedule, on or off, and exactly which rules are in it. */
export const PUT = ruleChange(async (request: Request, { params }: Ctx) => {
  const denied = devAccessDenied();
  if (denied) return denied;
  const read = await readSet(request);
  if ("refused" in read) return read.refused;
  const account = await requireAccount();
  // The app's own rules are switched on their own screens; a set would silently overrule them.
  const managed = managedRefusal(account.id, read.set.ruleIds);
  if (managed) return managed;
  try {
    const done = await updateRuleSet(getDb(), account.id, (await params).id, read.set);
    return done === "unknown_rule" ? unknownRule() : done ? NextResponse.json({ ok: true }) : setNotFound();
  } catch (error: any) {
    if (error?.code === "23505") return setNameTaken();
    throw error;
  }
});

/** Turn every rule in the set on or off together. */
export const PATCH = ruleChange(async (request: Request, { params }: Ctx) => {
  const denied = devAccessDenied();
  if (denied) return denied;
  const body = z.object({ enabled: z.boolean() }).safeParse(await request.json().catch(() => null));
  if (!body.success) return NextResponse.json({ error: "Send { enabled: true } or { enabled: false }." }, { status: 400 });
  return (await setRuleSetEnabled(getDb(), (await requireAccount()).id, (await params).id, body.data.enabled)) ? NextResponse.json({ ok: true }) : setNotFound();
});

/** Delete the set. Its rules stay. */
export const DELETE = ruleChange(async (_request: Request, { params }: Ctx) => {
  const denied = devAccessDenied();
  if (denied) return denied;
  return (await deleteRuleSet(getDb(), (await requireAccount()).id, (await params).id)) ? NextResponse.json({ ok: true }) : setNotFound();
});
