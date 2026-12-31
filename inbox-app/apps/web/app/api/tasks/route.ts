import { acceptTaskSuggestion, createTask, getDb } from "@app/db";
import { z } from "zod";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { answer, emailFor, fieldsSchema, readBody, refuse, stepsField } from "./shared";

const schema = z.strictObject({ fields: fieldsSchema, steps: stepsField.optional(), messageId: z.string().max(300).optional(), suggestionId: z.string().max(100).optional(), fromTemplate: z.boolean().optional() });

/** Make a task by hand, about an email or not, or from a suggestion the person changed first. */
export async function POST(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const account = await requireAccount();
  const body = await readBody(request, schema);
  if (!body.ok) return body.response;
  const { fields, steps, messageId, suggestionId, fromTemplate } = body.data;
  if (suggestionId) return answer(await acceptTaskSuggestion(getDb(), account.id, suggestionId, { fields, steps }));
  const email = messageId ? await emailFor(account, messageId) : null;
  if (messageId && !email) return refuse(404, "That email was not found.");
  return answer(await createTask(getDb(), account.id, fields, { email, steps, source: fromTemplate ? "template" : "person" }));
}
