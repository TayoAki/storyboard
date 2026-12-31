import type { MailReader } from "@app/mail";
import { NextResponse } from "next/server";
import { z } from "zod";
import { threadDomains } from "./prefill";

/** Server-side helpers shared by the compose page and its API routes. */

const address = z.string().min(3).max(254);
export const draftFields = {
  to: z.array(address).max(50),
  cc: z.array(address).max(50).default([]),
  subject: z.string().max(1000),
  body: z.string().max(200_000),
};
export const idField = z.string().min(1).max(300);

export const refuse = (status: number, error: string, extra: Record<string, unknown> = {}) => NextResponse.json({ error, ...extra }, { status });

/**
 * The domains already on a conversation, or undefined when the thread has no
 * sent or received message yet (a new email, or a forward): then nobody can
 * be "new to the conversation".
 */
export async function conversationDomains(reader: MailReader, threadId: string | null | undefined, ownerEmail: string): Promise<string[] | undefined> {
  if (!threadId) return undefined;
  const thread = await reader.getThread(threadId).catch(() => null);
  if (!thread || thread.messages.length === 0) return undefined;
  return threadDomains(thread.messages, ownerEmail);
}

/** The serialisable form of a send, as the API returns it. */
export const sendJson = (send: { id: string; draftId: string; status: string; sendAfter: Date | null; error: string | null; finishedAt: Date | null }) => ({
  id: send.id, draftId: send.draftId, status: send.status, sendAfter: send.sendAfter?.toISOString() ?? null, error: send.error, finishedAt: send.finishedAt?.toISOString() ?? null,
});
