import { getDb, listMailSearches, saveMailSearch } from "@app/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { readFields, readInput, saved } from "../_input";

const schema = z.object({ name: z.string().max(200), search: z.unknown() });

export async function GET() {
  const denied = devAccessDenied();
  if (denied) return denied;
  return NextResponse.json({ searches: await listMailSearches(getDb(), (await requireAccount()).id) });
}

export async function POST(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const input = await readInput(request, schema, "That saved search could not be read.");
  if ("refused" in input) return input.refused;
  const search = readFields(input.value.search);
  if ("refused" in search) return search.refused;
  return saved(await saveMailSearch(getDb(), (await requireAccount()).id, { name: input.value.name, search: search.fields }), "That saved search was not found.");
}
