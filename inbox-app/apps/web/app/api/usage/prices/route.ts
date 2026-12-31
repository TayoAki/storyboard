import { deleteModelPrice, getDb, listModelPrices, setModelPrice } from "@app/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { devAccessDenied, requireAccount } from "@/lib/account";

const model = z.string().trim().min(1).max(200);
const price = z.number().min(0).max(100000);
const putSchema = z.object({ model, inputPerMillion: price, outputPerMillion: price });
const deleteSchema = z.object({ model });

export async function GET() {
  const denied = devAccessDenied();
  if (denied) return denied;
  const account = await requireAccount();
  return NextResponse.json({ prices: await listModelPrices(getDb(), account.id) });
}

/** Set what the user pays for one model, in US dollars per million tokens. */
export async function PUT(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const body = putSchema.safeParse(await request.json().catch(() => null));
  if (!body.success) return NextResponse.json({ error: "Enter the model name and two prices of zero or more." }, { status: 400 });
  const account = await requireAccount();
  await setModelPrice(getDb(), account.id, body.data);
  return NextResponse.json({ ok: true });
}

export async function DELETE(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const body = deleteSchema.safeParse(await request.json().catch(() => null));
  if (!body.success) return NextResponse.json({ error: "Invalid body" }, { status: 400 });
  const account = await requireAccount();
  const removed = await deleteModelPrice(getDb(), account.id, body.data.model);
  return removed ? NextResponse.json({ ok: true }) : NextResponse.json({ error: "No price is saved for that model" }, { status: 404 });
}
