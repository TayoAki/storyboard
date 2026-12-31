import { CategoryError, coldStats, getColdFilter, getDb, placeColdFilter, setColdFilter } from "@app/db";
import { z } from "zod";
import { readBody, withAccount } from "../categories/_lib";
import { devAccessDenied } from "@/lib/account";

export async function GET() {
  const denied = devAccessDenied();
  if (denied) return denied;
  return withAccount(async (accountId) => ({ filter: await getColdFilter(getDb(), accountId), stats: await coldStats(getDb(), accountId) }));
}

const schema = z.union([
  z.object({ on: z.boolean(), mode: z.enum(["label", "archive", "ask"]).optional() }).strict(),
  z.object({ place: z.enum(["first", "last"]) }).strict(),
]);

/** Turn the filter on or off, choose what it does, or move its rule to the top or bottom of the list. */
export async function PUT(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  return withAccount(async (accountId) => {
    const body = await readBody(request, schema, "Say whether the filter is on, and what it does: label, archive or ask.");
    if ("place" in body) {
      if (!(await placeColdFilter(getDb(), accountId, body.place))) throw new CategoryError("Turn the filter on first.", 409);
    } else await setColdFilter(getDb(), accountId, body);
    return { ok: true, filter: await getColdFilter(getDb(), accountId) };
  });
}
