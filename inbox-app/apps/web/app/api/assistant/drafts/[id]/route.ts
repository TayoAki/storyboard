import { getDb, getRuleDraft, setRuleDraftOutcome } from "@app/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { notFound, readBody, type IdCtx } from "../../shared";

/** Polled by the page while the worker writes the proposal. */
export async function GET(_request: Request, { params }: IdCtx) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const draft = await getRuleDraft(getDb(), (await requireAccount()).id, (await params).id);
  if (!draft) return notFound();
  return NextResponse.json({ id: draft.id, status: draft.status, request: draft.request, proposal: draft.proposal, error: draft.error });
}

const schema = z.object({ outcome: z.enum(["accepted", "discarded"]), ruleId: z.string().max(80).optional() });

/** Record whether the user accepted or discarded the draft. The rule itself is created through /api/rules. */
export async function PATCH(request: Request, { params }: IdCtx) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const body = await readBody(request, schema);
  if (body.error) return body.error;
  const done = await setRuleDraftOutcome(getDb(), (await requireAccount()).id, (await params).id, body.data.outcome, body.data.ruleId);
  return done ? NextResponse.json({ ok: true }) : notFound();
}
