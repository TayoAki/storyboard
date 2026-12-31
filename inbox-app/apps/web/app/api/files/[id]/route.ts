import { deleteLibraryFile, getDb, getLibraryFile, LIBRARY_LIMITS, updateLibraryFile } from "@app/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { devAccessDenied, requireAccount } from "@/lib/account";

type Context = { params: Promise<{ id: string }> };
const missing = () => NextResponse.json({ error: "That file was not found." }, { status: 404 });
const schema = z.object({ name: z.string().max(300).optional(), note: z.string().max(LIBRARY_LIMITS.note, `Keep the note under ${LIBRARY_LIMITS.note} characters.`).optional() });

/** Rename a file or change its note. */
export async function PATCH(request: Request, { params }: Context) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Enter a name or a note." }, { status: 400 });
  const account = await requireAccount();
  const { id } = await params;
  if (!(await getLibraryFile(getDb(), account.id, id))) return missing();
  const result = await updateLibraryFile(getDb(), account.id, id, parsed.data);
  return result.ok ? NextResponse.json({ ok: true }) : NextResponse.json({ error: result.error }, { status: 400 });
}

/** Delete a file. Drafts that already carry it keep their copy. */
export async function DELETE(_request: Request, { params }: Context) {
  const denied = devAccessDenied();
  if (denied) return denied;
  return (await deleteLibraryFile(getDb(), (await requireAccount()).id, (await params).id)) ? NextResponse.json({ ok: true }) : missing();
}
