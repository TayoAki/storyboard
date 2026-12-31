import { getDb, saveAbsence, stopAbsence } from "@app/db";
import { NextResponse } from "next/server";
import { refuse } from "@/components/compose/server";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { readInput, saved } from "../../_input";
import { absenceSchema } from "../schema";

type Context = { params: Promise<{ id: string }> };

export async function PUT(request: Request, { params }: Context) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const input = await readInput(request, absenceSchema, "Check the days and the text.");
  if ("refused" in input) return input.refused;
  return saved(await saveAbsence(getDb(), (await requireAccount()).id, input.value, (await params).id), "That absence was not found.");
}

/** Turn it off now, or cancel one that has not begun. */
export async function DELETE(_request: Request, { params }: Context) {
  const denied = devAccessDenied();
  if (denied) return denied;
  return (await stopAbsence(getDb(), (await requireAccount()).id, (await params).id)) ? NextResponse.json({ ok: true }) : refuse(404, "That absence was not found, or is over already.");
}
