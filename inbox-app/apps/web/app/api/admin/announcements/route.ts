import { createAnnouncement, getDb } from "@app/db";
import { z } from "zod";
import { devAccessDenied } from "@/lib/account";
import { announcement, ENDS_FIRST, endsAfterStart } from "../announcements-schema";
import { asOperator, requestId } from "../shared";

const schema = z.object({ id: requestId, ...announcement }).refine(endsAfterStart, ENDS_FIRST);

export async function POST(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  return asOperator(request, schema, (operator, { id, reason, ...input }) => createAnnouncement(getDb(), operator, id, input, reason));
}
