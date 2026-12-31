import { createFact, getDb, listFacts } from "@app/db";
import { NextResponse } from "next/server";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { factSchema, limitResponse, readBody } from "../shared";

export async function GET() {
  const denied = devAccessDenied();
  if (denied) return denied;
  return NextResponse.json({ facts: await listFacts(getDb(), (await requireAccount()).id) });
}

export async function POST(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const body = await readBody(request, factSchema);
  if (body.error) return body.error;
  try {
    return NextResponse.json({ fact: await createFact(getDb(), (await requireAccount()).id, body.data) });
  } catch (error) {
    return limitResponse(error);
  }
}
