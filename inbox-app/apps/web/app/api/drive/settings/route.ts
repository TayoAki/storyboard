import { DRIVE_LIMITS } from "@app/core";
import { getDb, saveDriveSettings } from "@app/db";
import { z } from "zod";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { answer, id, planLacks, readBody } from "../shared";

const schema = z.strictObject({ drive: id.optional(), auto: z.boolean().optional(), ask: z.boolean().optional(), instructions: z.string().max(DRIVE_LIMITS.instructions).optional() });
/** Which drive attachments go to, whether they go by themselves, and what the AI goes by. */
export async function PUT(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const account = await requireAccount();
  const body = await readBody(request, schema);
  if (!body.ok) return body.response;
  return (body.data.auto && (await planLacks(account.id))) || answer(await saveDriveSettings(getDb(), account.id, body.data));
}
