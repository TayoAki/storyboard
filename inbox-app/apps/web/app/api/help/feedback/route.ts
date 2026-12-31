import { countHelpVote, getDb, HELP_ANSWERS } from "@app/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { ARTICLES } from "@/content/help";

const schema = z.object({ article: z.string().max(80), answer: z.enum(HELP_ANSWERS) }).strict();

/** Counts a "Was this helpful?" answer. Works signed out, and records nothing about who answered. Unknown articles are refused, so the table cannot fill up with made-up names. */
export async function POST(request: Request) {
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Choose one of the answers." }, { status: 400 });
  if (!ARTICLES.some((article) => article.slug === parsed.data.article)) return NextResponse.json({ error: "There is no such article." }, { status: 404 });
  await countHelpVote(getDb(), parsed.data.article, parsed.data.answer);
  return NextResponse.json({ ok: true });
}
