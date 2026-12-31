import { getDb, saveTeamSettings, TEAM_NAME_MAX } from "@app/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { readBody } from "../shared";

const who = z.enum(["member", "admin"]);
const schema = z.object({ name: z.string().trim().max(TEAM_NAME_MAX).nullable(), send: who, rules: who, replies: who });

/** The team's name, and what members may do. */
export async function PUT(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const body = await readBody(request, schema, `Give a name of up to ${TEAM_NAME_MAX} characters and choose who may do each thing.`);
  if (body.refused) return body.refused;
  const { name, ...policy } = body.data;
  await saveTeamSettings(getDb(), (await requireAccount()).id, { name, policy });
  return NextResponse.json({ ok: true });
}
