import { changeAnnouncement, endAnnouncement, getDb } from "@app/db";
import { z } from "zod";
import { devAccessDenied } from "@/lib/account";
import { announcement, ENDS_FIRST, endsAfterStart } from "../../announcements-schema";
import { asOperator, onlyReason } from "../../shared";

type Context = { params: Promise<{ id: string }> };
const schema = z.object(announcement).refine(endsAfterStart, ENDS_FIRST);

export async function PUT(request: Request, { params }: Context) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const { id } = await params;
  return asOperator(request, schema, (operator, { reason, ...input }) => changeAnnouncement(getDb(), operator, id, input, reason));
}

/** Stop showing it now. It stays in the list. */
export async function DELETE(request: Request, { params }: Context) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const { id } = await params;
  return asOperator(request, onlyReason, (operator, body) => endAnnouncement(getDb(), operator, id, body.reason));
}
