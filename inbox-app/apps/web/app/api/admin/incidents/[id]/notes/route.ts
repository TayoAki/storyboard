import { addIncidentNote, getDb } from "@app/db";
import { z } from "zod";
import { devAccessDenied } from "@/lib/account";
import { asOperator, paragraphs, requestId } from "../../../shared";

const schema = z.object({ id: requestId, body: paragraphs("The note", 4000), status: z.enum(["open", "watching", "resolved"], "Say where it stands.") });

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const { id } = await params;
  return asOperator(request, schema, (operator, note) => addIncidentNote(getDb(), operator, id, note));
}
