import { getDb, saveTaskSettings } from "@app/db";
import { z } from "zod";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { answer, readBody } from "../shared";

const schema = z.strictObject({ suggestions: z.boolean(), channelId: z.string().max(100).nullable(), remindTime: z.string().max(5) });

export async function PUT(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const account = await requireAccount();
  const body = await readBody(request, schema);
  return body.ok ? answer(await saveTaskSettings(getDb(), account.id, body.data)) : body.response;
}
