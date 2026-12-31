import type { AuthUser, Writer } from "@app/db";
import { z } from "zod";
import { answer, readBody, refuse } from "../calendar/shared";

/** What the meeting routes share. The database layer checks the meaning of what is sent. */
export { answer, readBody, refuse };

export type RouteId = { params: Promise<{ id: string }> };
/** The id from the address. One that cannot be read is one that does not exist. */
export async function idOf({ params }: RouteId): Promise<string> {
  const { id } = await params;
  try {
    return decodeURIComponent(id);
  } catch {
    return "";
  }
}

/** Whose name goes with what is written. */
export const writerOf = (user: AuthUser): Writer => ({ id: user.id, name: user.name || user.email });

const text = (max: number) => z.string().max(max);
export const ownMeetingSchema = z.object({ title: text(500), day: text(10), startTime: text(5), endTime: text(5), location: text(1000), people: z.array(text(300)).max(200) });
export const actionSchema = z.object({
  text: text(2000), dueOn: text(10).nullable(),
  owner: z.discriminatedUnion("kind", [z.object({ kind: z.literal("us") }), z.object({ kind: z.literal("person"), email: text(300) }), z.object({ kind: z.literal("name"), name: text(200) })]),
});
export const pointSchema = z.object({ text: text(2000), minutes: z.number().nullable() });
export const templateSchema = z.object({ name: text(300), about: text(1000), items: z.array(pointSchema).max(100) });
