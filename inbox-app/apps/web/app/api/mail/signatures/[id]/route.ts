import { deleteSignature, getDb, saveSignature } from "@app/db";
import { NextResponse } from "next/server";
import { refuse } from "@/components/compose/server";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { readInput, saved } from "../../_input";
import { signatureSchema } from "../schema";

type Context = { params: Promise<{ id: string }> };
const MISSING = "That signature was not found.";

export async function PUT(request: Request, { params }: Context) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const input = await readInput(request, signatureSchema, "That signature could not be read.");
  if ("refused" in input) return input.refused;
  return saved(await saveSignature(getDb(), (await requireAccount()).id, { ...input.value, id: (await params).id }), MISSING);
}

export async function DELETE(_request: Request, { params }: Context) {
  const denied = devAccessDenied();
  if (denied) return denied;
  return (await deleteSignature(getDb(), (await requireAccount()).id, (await params).id)) ? NextResponse.json({ ok: true }) : refuse(404, MISSING);
}
