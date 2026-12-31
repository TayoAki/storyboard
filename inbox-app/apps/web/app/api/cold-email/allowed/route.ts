import { isValidEmail } from "@app/core";
import { addColdAllowed, getDb, listColdAllowed } from "@app/db";
import { z } from "zod";
import { readBody, withAccount } from "../../categories/_lib";
import { devAccessDenied } from "@/lib/account";

export async function GET() {
  const denied = devAccessDenied();
  if (denied) return denied;
  return withAccount(async (accountId) => ({ allowed: await listColdAllowed(getDb(), accountId) }));
}

/** Never judge mail from this address. */
export async function POST(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  return withAccount(async (accountId) => {
    const { email } = await readBody(request, z.object({ email: z.string().trim().max(254).refine(isValidEmail) }), "Enter one full address, like name@example.com.");
    return { ok: true, added: await addColdAllowed(getDb(), accountId, email) };
  });
}
