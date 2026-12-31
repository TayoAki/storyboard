import { CategoryError, decideSuggestions, getDb, listCategorySuggestions } from "@app/db";
import { z } from "zod";
import { readBody, withAccount } from "../_lib";
import { devAccessDenied } from "@/lib/account";

export async function GET() {
  const denied = devAccessDenied();
  if (denied) return denied;
  return withAccount(async (accountId) => ({ suggestions: await listCategorySuggestions(getDb(), accountId) }));
}

const schema = z.object({ ids: z.array(z.string().min(1).max(100)).min(1).max(500), decision: z.enum(["accept", "dismiss"]) });

/** Accept suggestions (they become the user's own choice) or dismiss them. */
export async function POST(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  return withAccount(async (accountId) => {
    const body = await readBody(request, schema, "Choose at least one suggestion, and accept or dismiss.");
    const changed = await decideSuggestions(getDb(), accountId, body.ids, body.decision === "accept");
    if (changed === 0) throw new CategoryError("Those suggestions are no longer open.", 404);
    return { ok: true, changed };
  });
}
