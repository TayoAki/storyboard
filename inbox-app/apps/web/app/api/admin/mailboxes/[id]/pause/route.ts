import { getDb, pauseMailbox, resumeMailbox } from "@app/db";
import { z } from "zod";
import { devAccessDenied } from "@/lib/account";
import { asOperator, line, onlyReason, reason } from "../../../shared";

type Context = { params: Promise<{ id: string }> };
const schema = z.object({ message: line("What the customer reads", 300), reason });

/** The worker starts nothing for this mailbox until it is resumed. `message` is shown to the customer, `reason` is not. */
export async function POST(request: Request, { params }: Context) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const { id } = await params;
  return asOperator(request, schema, (operator, body) => pauseMailbox(getDb(), operator, { mailboxId: id, ...body }));
}

export async function DELETE(request: Request, { params }: Context) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const { id } = await params;
  return asOperator(request, onlyReason, (operator, body) => resumeMailbox(getDb(), operator, { mailboxId: id, reason: body.reason }));
}
