import { getChannel, getDb, removeChannel, updateChannel } from "@app/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { devAccessDenied, requireAccount } from "@/lib/account";

type Ctx = { params: Promise<{ id: string }> };
const schema = z.object({ name: z.string().max(200), hourlyCap: z.number(), paused: z.boolean(), secret: z.string().max(500) }).partial().strict();
const notFound = () => NextResponse.json({ error: "That channel was not found." }, { status: 404 });

export async function GET(_request: Request, { params }: Ctx) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const channel = await getChannel(getDb(), (await requireAccount()).id, (await params).id);
  return channel ? NextResponse.json({ channel }) : notFound();
}

/** Rename, change the hourly limit, pause or resume, or replace a Slack address. */
export async function PATCH(request: Request, { params }: Ctx) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "That request was not understood." }, { status: 400 });
  const { id } = await params;
  const account = await requireAccount();
  if (!(await getChannel(getDb(), account.id, id))) return notFound();
  const result = await updateChannel(getDb(), account.id, id, parsed.data);
  return NextResponse.json(result, { status: result.ok ? 200 : 400 });
}

export async function DELETE(_request: Request, { params }: Ctx) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const { id } = await params;
  const account = await requireAccount();
  if (!(await getChannel(getDb(), account.id, id))) return notFound();
  const result = await removeChannel(getDb(), account.id, id);
  return NextResponse.json(result, { status: result.ok ? 200 : 409 });
}
