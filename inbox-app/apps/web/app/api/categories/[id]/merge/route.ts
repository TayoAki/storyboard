import { mergeCategories } from "@app/db";
import { z } from "zod";
import { readBody, withAccount, type IdContext } from "../../_lib";
import { rulesDb } from "@/app/api/rules/shared";
import { devAccessDenied } from "@/lib/account";

/** Move every sender of this category into another one, point rules there, and delete this one. */
export async function POST(request: Request, { params }: IdContext) {
  const denied = devAccessDenied();
  if (denied) return denied;
  return withAccount(async (accountId) => {
    const { into } = await readBody(request, z.object({ into: z.string().min(1).max(100) }), "Choose the category to merge into.");
    return { ok: true, ...(await mergeCategories(await rulesDb(), accountId, (await params).id, into)) };
  });
}
