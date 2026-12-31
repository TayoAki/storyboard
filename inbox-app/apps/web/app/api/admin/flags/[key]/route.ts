import { getDb, resetFlag, setFlag } from "@app/db";
import { z } from "zod";
import { devAccessDenied } from "@/lib/account";
import { asOperator, onlyReason, reason } from "../../shared";

type Context = { params: Promise<{ key: string }> };
const schema = z.object({
  enabled: z.boolean(),
  rollout: z.number({ error: "The share of mailboxes is a whole number from 0 to 100." }).int("The share of mailboxes is a whole number from 0 to 100.").min(0, "The share of mailboxes is a whole number from 0 to 100.").max(100, "The share of mailboxes is a whole number from 0 to 100."),
  targets: z.array(z.object({ mailboxId: z.string().min(1).max(200), on: z.boolean() })).max(200, "At most 200 mailboxes can be chosen one by one."),
  reason,
});

export async function PUT(request: Request, { params }: Context) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const { key } = await params;
  return asOperator(request, schema, (operator, { reason: why, ...input }) => setFlag(getDb(), operator, key, input, why));
}

/** Back to what the code says. */
export async function DELETE(request: Request, { params }: Context) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const { key } = await params;
  return asOperator(request, onlyReason, (operator, body) => resetFlag(getDb(), operator, key, body.reason));
}
