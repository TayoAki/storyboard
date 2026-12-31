import { getDb, listSteps } from "@app/db";
import { NextResponse } from "next/server";
import { devAccessDenied, requireAccount } from "@/lib/account";

/** The saved tool steps, as choices for a rule. */
export async function GET() {
  const denied = devAccessDenied();
  if (denied) return denied;
  const steps = await listSteps(getDb(), (await requireAccount()).id);
  return NextResponse.json({ choices: steps.map((step) => ({ value: step.id, label: `${step.name} (${step.connectionName})` })) });
}
