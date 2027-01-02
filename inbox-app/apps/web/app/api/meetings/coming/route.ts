import { callsWithVisits, getDb } from "@app/db";
import { NextResponse } from "next/server";
import { devAccessDenied, requireAccount } from "@/lib/account";

export const dynamic = "force-dynamic";

/** The calls of the next two days that the app offers to record. Those the notetaker goes to are not offered as well. An open page asks now and then, to say so in time. */
export async function GET() {
  const denied = devAccessDenied();
  if (denied) return denied;
  const { calls } = await callsWithVisits(getDb(), (await requireAccount()).id);
  return NextResponse.json({ calls: calls.filter((one) => one.offered && !one.joins).map(({ meeting, link }) => ({ ref: meeting.ref, title: meeting.title, start: meeting.start, end: meeting.end, link })) }, { headers: { "cache-control": "no-store" } });
}
