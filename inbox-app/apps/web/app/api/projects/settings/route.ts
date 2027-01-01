import { FILE_NAMINGS } from "@app/core";
import { getDb, saveProjectSettings } from "@app/db";
import { z } from "zod";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { answer, readBody } from "../../tasks/shared";

/** Whether the AI files new email by itself, and how files are named. */
export async function PUT(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const account = await requireAccount();
  const body = await readBody(request, z.strictObject({ auto: z.boolean().optional(), naming: z.enum(FILE_NAMINGS).optional() }));
  return body.ok ? answer({ ok: true, ...(await saveProjectSettings(getDb(), account.id, body.data)) }) : body.response;
}
