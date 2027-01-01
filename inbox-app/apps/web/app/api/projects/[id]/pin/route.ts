import { getDb, pinProject } from "@app/db";
import { z } from "zod";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { answer, readBody } from "../../../tasks/shared";

export async function PUT(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const account = await requireAccount();
  const body = await readBody(request, z.strictObject({ pinned: z.boolean() }));
  return body.ok ? answer(await pinProject(getDb(), account.id, (await params).id, body.data.pinned)) : body.response;
}
