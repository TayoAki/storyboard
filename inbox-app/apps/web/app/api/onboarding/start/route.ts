import { CATEGORY_CHOICES, SETUP_CATEGORIES, SUGGESTED_CATEGORIES } from "@app/core";
import { setUpCategories, setUpDrafts } from "@app/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { rulesDb } from "@/app/api/rules/shared";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { ruleChange } from "@/lib/rule-refusal";

const KEEP = new Set(SETUP_CATEGORIES.filter((category) => !category.canArchive).map((category) => category.id));
const ids = [...SETUP_CATEGORIES, ...SUGGESTED_CATEGORIES].map((category) => category.id);
const schema = z.union([
  z.object({ choices: z.partialRecord(z.enum(ids), z.enum(CATEGORY_CHOICES)).refine((choices) => Object.entries(choices).every(([id, choice]) => choice !== "archive" || !KEEP.has(id))) }).strict(),
  z.object({ drafts: z.boolean() }).strict(),
]);

/** The answers of the guided setup that change rules: what to do with each category, and whether to write drafts. */
export const POST = ruleChange(async (request: Request) => {
  const denied = devAccessDenied();
  if (denied) return denied;
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Choose what to do with each category." }, { status: 400 });
  const account = await requireAccount();
  const db = await rulesDb();
  if ("drafts" in parsed.data) return NextResponse.json({ ok: true, on: await setUpDrafts(db, account.id, parsed.data.drafts) });
  return NextResponse.json({ ok: true, ...(await setUpCategories(db, account.id, parsed.data.choices as Parameters<typeof setUpCategories>[2])) });
});
