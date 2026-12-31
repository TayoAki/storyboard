import { CATEGORY_COLORS, CATEGORY_LIMITS } from "@app/core";
import { categoryOverview, createCategory, ensureCategories, getDb } from "@app/db";
import { z } from "zod";
import { readBody, withAccount } from "./_lib";
import { devAccessDenied } from "@/lib/account";

/** Every category with how many senders and emails it has. */
export async function GET() {
  const denied = devAccessDenied();
  if (denied) return denied;
  return withAccount(async (accountId) => {
    await ensureCategories(getDb(), accountId);
    return categoryOverview(getDb(), accountId);
  });
}

const schema = z.object({ name: z.string().max(200), description: z.string().max(CATEGORY_LIMITS.description).nullish(), color: z.enum(CATEGORY_COLORS).optional() });

export async function POST(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  return withAccount(async (accountId) => {
    const body = await readBody(request, schema, `Give the category a name, and keep the description under ${CATEGORY_LIMITS.description} characters.`);
    return { ok: true, category: await createCategory(getDb(), accountId, body) };
  });
}
