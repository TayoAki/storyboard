import { deleteMailSearch, getDb, saveMailSearch } from "@app/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { refuse } from "@/components/compose/server";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { readFields, readInput, saved } from "../../_input";

const schema = z.object({ name: z.string().max(200), search: z.unknown() });
const MISSING = "That saved search was not found.";
type Context = { params: Promise<{ id: string }> };

export async function PUT(request: Request, { params }: Context) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const input = await readInput(request, schema, "That saved search could not be read.");
  if ("refused" in input) return input.refused;
  const search = readFields(input.value.search);
  if ("refused" in search) return search.refused;
  return saved(await saveMailSearch(getDb(), (await requireAccount()).id, { id: (await params).id, name: input.value.name, search: search.fields }), MISSING);
}

/** Removes the saved search only. No email is touched. */
export async function DELETE(_request: Request, { params }: Context) {
  const denied = devAccessDenied();
  if (denied) return denied;
  return (await deleteMailSearch(getDb(), (await requireAccount()).id, (await params).id)) ? NextResponse.json({ ok: true }) : refuse(404, MISSING);
}
