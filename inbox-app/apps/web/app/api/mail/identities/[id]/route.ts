import { deleteIdentity, getDb, getIdentity, mailDetailsFor, saveIdentity } from "@app/db";
import { NextResponse } from "next/server";
import { refuse } from "@/components/compose/server";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { readInput, saved } from "../../_input";
import { mailError } from "../../_lib";
import { identitySchema } from "../schema";

type Context = { params: Promise<{ id: string }> };
const MISSING = "That name and address was not found.";

export async function PUT(request: Request, { params }: Context) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const input = await readInput(request, identitySchema, "That name and address could not be read.");
  if ("refused" in input) return input.refused;
  const account = await requireAccount();
  const { id } = await params;
  if (!(await getIdentity(getDb(), account.id, id))) return refuse(404, MISSING);
  try {
    return saved(await saveIdentity(getDb(), account.id, { ...input.value, id }, await mailDetailsFor(getDb(), account).listSendAs()), MISSING);
  } catch (error) {
    return mailError(error);
  }
}

export async function DELETE(_request: Request, { params }: Context) {
  const denied = devAccessDenied();
  if (denied) return denied;
  return (await deleteIdentity(getDb(), (await requireAccount()).id, (await params).id)) ? NextResponse.json({ ok: true }) : refuse(404, MISSING);
}
