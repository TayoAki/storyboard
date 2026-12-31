import { getDb, openIncident } from "@app/db";
import { z } from "zod";
import { devAccessDenied } from "@/lib/account";
import { asOperator, line, moment, paragraphs, requestId } from "../shared";

const schema = z.object({ id: requestId, title: line("The title", 160), severity: z.enum(["minor", "major"], "Say how bad it is."), startedAt: moment, note: paragraphs("The first note", 4000) })
  .refine((input) => !input.startedAt || input.startedAt.getTime() <= Date.now() + 60_000, { message: "It cannot start in the future." });

export async function POST(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  return asOperator(request, schema, (operator, { id, ...input }) => openIncident(getDb(), operator, id, input));
}
