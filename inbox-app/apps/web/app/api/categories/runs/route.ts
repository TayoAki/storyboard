import { createCategoryRun, getDb, listCategoryRuns } from "@app/db";
import { z } from "zod";
import { readBody, withAccount } from "../_lib";
import { devAccessDenied } from "@/lib/account";

export async function GET() {
  const denied = devAccessDenied();
  if (denied) return denied;
  return withAccount(async (accountId) => ({ runs: await listCategoryRuns(getDb(), accountId, 10) }));
}

const schema = z.union([
  z.object({ scope: z.literal("uncategorised") }),
  z.object({ scope: z.literal("selected"), senderIds: z.array(z.string().min(1).max(100)).min(1).max(500) }),
]);

/** Ask the worker to sort senders with AI. One run at a time. */
export async function POST(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  return withAccount(async (accountId) => ({ ok: true, ...(await createCategoryRun(getDb(), accountId, await readBody(request, schema, "Say which senders to sort."))) }));
}
