import { CATEGORY_COLORS, CATEGORY_LIMITS } from "@app/core";
import { CategoryError, deleteCategory, getCategoryDetail, getDb, updateCategory } from "@app/db";
import { z } from "zod";
import { readBody, withAccount, type IdContext } from "../_lib";
import { rulesDb } from "@/app/api/rules/shared";
import { devAccessDenied } from "@/lib/account";

export async function GET(_request: Request, { params }: IdContext) {
  const denied = devAccessDenied();
  if (denied) return denied;
  return withAccount(async (accountId) => {
    const detail = await getCategoryDetail(getDb(), accountId, (await params).id);
    if (!detail) throw new CategoryError("That category no longer exists.", 404);
    return detail;
  });
}

const schema = z
  .object({ name: z.string().max(200).optional(), description: z.string().max(CATEGORY_LIMITS.description).nullish(), color: z.enum(CATEGORY_COLORS).optional() })
  .refine((patch) => Object.values(patch).some((value) => value !== undefined));

/** Rename or edit. Rules that use the old name are changed in the same transaction. */
export async function PATCH(request: Request, { params }: IdContext) {
  const denied = devAccessDenied();
  if (denied) return denied;
  return withAccount(async (accountId) => {
    const patch = await readBody(request, schema, "Send a name, a description or a colour.");
    return { ok: true, ...(await updateCategory(await rulesDb(), accountId, (await params).id, patch)) };
  });
}

/** Refused with 409 while a rule uses the category. */
export async function DELETE(_request: Request, { params }: IdContext) {
  const denied = devAccessDenied();
  if (denied) return denied;
  return withAccount(async (accountId) => ({ ok: true, ...(await deleteCategory(getDb(), accountId, (await params).id)) }));
}
