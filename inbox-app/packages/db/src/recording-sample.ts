import { addDays, wallParts } from "@app/core";
import { createCalendarEvent } from "./calendar-events";
import { getCalendarSettings } from "./calendar-store";
import type { Db } from "./db";
import { finishNotes, startNotes } from "./recording-notes";
import { addRecordingLine, startRecording } from "./recordings";

const NORA = "nora@fernhill.example";
/** Seconds, who, words. */
const SAID: [number, "me" | "Nora" | "Theo", string][] = [
  [2, "Nora", "Hi, can you hear us? Theo is here as well, he does the accounts."],
  [9, "me", "Yes, loud and clear. Hello Theo. Everybody is fine with me recording this for the notes?"],
  [16, "Theo", "Sure, go ahead."],
  [20, "me", "Good. You had a look at the drawings. What do you think?"],
  [25, "Nora", "We love the long wall. Let us go with oak there, and painted shelves in the children's corner."],
  [34, "me", "Oak for the long wall, then. I need the exact length of the children's corner, last time you said about twelve metres."],
  [43, "Nora", "I will measure it again and send you the number within three days."],
  [50, "Theo", "About the money. Your quote says 4,200 for everything. Could we pay in three parts?"],
  [59, "me", "Three parts is fine. One when we start, one when the shelves are up, and the last one when you have checked everything."],
  [70, "Theo", "Perfect, that works for us. Please put the invoice in the name of Fernhill Books Limited."],
  [78, "me", "I will send you a new quote with the three payments tomorrow."],
  [85, "Nora", "And the damp wall? The landlord still has not said anything."],
  [91, "me", "We cannot put oak on a damp wall. If he does not answer this week, we start on the other side."],
  [101, "Nora", "All right. We open the new room on the twentieth, so there is not much time."],
  [109, "me", "It is tight, but it works if we start next Monday. I will book the van for that."],
  [117, "Nora", "Wonderful. Thank you!"],
  [120, "Theo", "Thanks, bye."],
];

/** One call from two days ago, already written down. Made through the same functions as a real one. */
export async function addRecordingSample(db: Db, accountId: string, userId: string | null, now = new Date()): Promise<boolean> {
  if ((await db.query("select 1 from meeting_recordings where mail_account_id = $1 limit 1", [accountId])).length) return false;
  const { timezone } = await getCalendarSettings(db, accountId);
  const day = addDays(wallParts(now, timezone).day, -2);
  const event = await createCalendarEvent(db, accountId, {
    title: "Call with Fernhill Books", description: "", location: "Video call", allDay: false, startDay: day, startTime: "11:00", endDay: day, endTime: "11:15", timezone, repeat: null, busy: true, people: [NORA, "theo@fernhill.example"],
  }, "sample");
  if (!event.ok) return false;
  const [row] = await db.query<{ starts_at: Date }>("select starts_at from calendar_events where id = $1", [event.id]);
  const made = await startRecording(db, accountId, { ref: event.id }, "call", userId, row!.starts_at);
  if (!made.ok) return false;
  for (const [at, who, text] of SAID) {
    const track = who === "me" ? "me" : "them";
    await addRecordingLine(db, accountId, made.id, { track, atMs: at * 1_000, longMs: Math.min(6_500, text.length * 65), text });
    if (who !== "me") await db.query("update meeting_lines set speaker = $3 where recording_id = $1 and track = 'them' and at_ms = $2", [made.id, at * 1_000, `${who} Vale`]);
  }
  await db.query("update meeting_recordings set status = 'queued', seconds = 124, ended_at = started_at + interval '124 seconds', emailed_at = now(), drafted_at = now() where id = $1", [made.id]);
  await startNotes(db, made.id);
  const on = (days: number) => addDays(day, days);
  return finishNotes(db, made.id, {
    aiSkipped: null, model: null, tokensIn: 0, tokensOut: 0,
    notes: {
      overview: "Nora and Theo liked the drawings and chose oak for the long wall. They pay the 4,200 in three parts. Work can start next Monday, so that the room is ready for the opening on the twentieth. The damp wall is not settled: the landlord has not answered.",
      decisions: [{ text: "Oak for the long wall, painted shelves in the children’s corner", atMs: 25_000 }, { text: "Payment in three parts: at the start, when the shelves are up, and after the final check", atMs: 59_000 }],
      actions: [
        { text: "Send a new quote with the three payments", owner: "me", dueOn: on(1), atMs: 78_000 }, { text: "Book the van for next Monday", owner: "me", dueOn: null, atMs: 109_000 },
        { text: "Measure the children’s corner and send the number", owner: NORA, dueOn: on(3), atMs: 43_000 },
      ],
      questions: [{ text: "When will the landlord deal with the damp wall?", atMs: 85_000 }],
      unproven: 0,
    },
  });
}
