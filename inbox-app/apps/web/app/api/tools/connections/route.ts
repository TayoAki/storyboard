import { createConnection, getDb, listConnections } from "@app/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { answer, readBody, refused } from "../_lib";

const schema = z.object({ name: z.string().max(200), url: z.string().max(2000), secret: z.string().max(5000).optional() }).strict();

export async function GET() {
  const denied = devAccessDenied();
  if (denied) return denied;
  return NextResponse.json({ connections: await listConnections(getDb(), (await requireAccount()).id) });
}

/** Save a connection. The worker then looks at the server; nothing is called from here, and the key is never part of an answer. */
export async function POST(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const body = await readBody(request, schema);
  if (!body) return refused("Give it a name and paste the server’s address.");
  return answer(await createConnection(getDb(), (await requireAccount()).id, body));
}
