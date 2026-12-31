import { getDb, setAutoCategorise } from "@app/db";
import { z } from "zod";
import { readBody, withAccount } from "../_lib";
import { devAccessDenied } from "@/lib/account";

/** Whether the AI sorts new senders by itself. */
export async function PUT(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  return withAccount(async (accountId) => {
    const { autoNew } = await readBody(request, z.object({ autoNew: z.boolean() }), "Send { autoNew: true } or { autoNew: false }.");
    await setAutoCategorise(getDb(), accountId, autoNew);
    return { ok: true, autoNew };
  });
}
