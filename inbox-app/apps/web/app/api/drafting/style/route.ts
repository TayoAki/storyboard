import { getDb, getOpenStyleRun, requestStyleLearning, STYLE_DAILY_LIMIT, styleRunsToday } from "@app/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { fail, readBody } from "../shared";

/** The run that is in progress or waiting for the user's decision, if any. */
export async function GET() {
  const denied = devAccessDenied();
  if (denied) return denied;
  return NextResponse.json({ run: await getOpenStyleRun(getDb(), (await requireAccount()).id) });
}

// Reading sent mail is opt-in: the request must say the user agreed to what the screen describes.
const schema = z.object({ consent: z.literal(true, { message: "Confirm that the app may read your recent sent mail" }) });

/** Start "learn my style". The worker reads recent sent mail once and writes a description for the user to review. */
export async function POST(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const body = await readBody(request, schema);
  if (body.error) return body.error;
  const db = getDb();
  const account = await requireAccount();
  if ((await styleRunsToday(db, account.id)) >= STYLE_DAILY_LIMIT) return fail(`You can do this ${STYLE_DAILY_LIMIT} times a day. Try again tomorrow.`, 429);
  const id = await requestStyleLearning(db, account.id);
  return id ? NextResponse.json({ id }) : fail("Your sent mail is already being read. Wait for it to finish.", 409);
}
