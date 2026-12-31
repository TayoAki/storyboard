import { getDb, mailReaderFor, type MailAccount, type TaskEmail } from "@app/db";
import { NextResponse } from "next/server";
import { z } from "zod";

/** What the task routes share: answers, and the shapes they accept. The database layer checks the meaning. */

export const refuse = (status: number, error: string) => NextResponse.json({ error }, { status });
/** "…was not found." is 404, whoever asks, so another mailbox's id looks like one that does not exist. */
export const answer = (result: { ok: true } | { ok: false; error: string }) => (result.ok ? NextResponse.json(result) : refuse(/not found/.test(result.error) ? 404 : 400, result.error));
export async function readBody<T>(request: Request, schema: z.ZodType<T>): Promise<{ ok: true; data: T } | { ok: false; response: NextResponse }> {
  const parsed = schema.safeParse(await request.json().catch(() => null));
  return parsed.success ? { ok: true, data: parsed.data } : { ok: false, response: refuse(400, "Some of what was sent could not be read. Check the form and try again.") };
}

const text = (max: number) => z.string().max(max);
const orNull = (max: number) => text(max).nullable();
export const reminderField = z.enum(["none", "morning", "at", "hour", "day_before", "custom"]);
export const priorityField = z.enum(["low", "normal", "high"]);
export const statusField = z.enum(["todo", "doing", "waiting", "done"]);
export const stepsField = z.array(text(1000)).max(50);
export const fieldsSchema = z.strictObject({
  title: text(1000), notes: text(20_000), priority: priorityField, projectId: orNull(100), assigneeId: orNull(100), dueDay: orNull(10), dueTime: orNull(5), planDay: orNull(10), minutes: z.number().nullable(),
  remind: reminderField, remindDay: orNull(10), remindTime: orNull(5), repeat: orNull(500),
});
export const projectSchema = z.strictObject({ name: text(300), notes: text(10_000), color: z.number().int(), dueDay: orNull(10) });
export const templateSchema = z.strictObject({
  name: text(300), title: text(1000), notes: text(20_000), priority: priorityField, projectId: orNull(100), assigneeId: orNull(100), dueInDays: z.number().nullable(), dueTime: orNull(5), remind: reminderField, minutes: z.number().nullable(), steps: stepsField,
});

/** The email a task is about. Sender and subject come from the mailbox, never from the request. */
export async function emailFor(account: MailAccount, messageId: string): Promise<TaskEmail | null> {
  const message = await mailReaderFor(getDb(), account).getMessage(messageId).catch(() => null);
  return message ? { messageId: message.id, threadId: message.threadId, from: message.from.name || message.from.email, subject: message.subject } : null;
}
