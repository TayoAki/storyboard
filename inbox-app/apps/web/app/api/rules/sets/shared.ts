import { cleanSchedule, scheduleProblem } from "@app/core";
import { NextResponse } from "next/server";
import { z } from "zod";

const day = z.string().max(10);
const time = z.string().max(5);

/** What the set form sends, for creating and for replacing a set. */
const setSchema = z
  .object({
    name: z.string().trim().min(1, "Give the set a name.").max(60, "Keep the name under 60 characters."),
    enabled: z.boolean().default(true),
    schedule: z.object({ from: day.optional(), to: day.optional(), weekdays: z.array(z.number()).max(7).optional(), start: time.optional(), end: time.optional() }).nullish(),
    ruleIds: z.array(z.string().min(1).max(100)).max(500).default([]),
  })
  .superRefine((set, ctx) => {
    const problem = set.schedule ? scheduleProblem(set.schedule) : null;
    if (problem) ctx.addIssue({ code: "custom", path: ["schedule"], message: problem });
  })
  .transform((set) => ({ ...set, schedule: cleanSchedule(set.schedule) }));

export async function readSet(request: Request): Promise<{ set: z.output<typeof setSchema> } | { refused: NextResponse }> {
  const parsed = setSchema.safeParse(await request.json().catch(() => null));
  if (parsed.success) return { set: parsed.data };
  const issues = parsed.error.issues.map((issue) => ({ path: issue.path.join("."), message: issue.message }));
  return { refused: NextResponse.json({ error: [...new Set(issues.map((issue) => issue.message))].join(" "), issues }, { status: 400 }) };
}

export const setNotFound = () => NextResponse.json({ error: "That rule set no longer exists." }, { status: 404 });
export const setNameTaken = () => NextResponse.json({ error: "You already have a rule set with that name. Choose another name." }, { status: 409 });
export const unknownRule = () => NextResponse.json({ error: "One of the rules no longer exists. Reload the page and try again." }, { status: 409 });
