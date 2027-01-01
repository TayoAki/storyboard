import * as meetingRecord from "@/app/api/meetings/[id]/record/route";
import * as recordingFinish from "@/app/api/meetings/recordings/[id]/finish/route";
import * as recordingNotes from "@/app/api/meetings/recordings/[id]/notes/route";
import * as recordingPieces from "@/app/api/meetings/recordings/[id]/pieces/route";
import * as recording from "@/app/api/meetings/recordings/[id]/route";
import * as recordingSpeaker from "@/app/api/meetings/recordings/[id]/speaker/route";
import type { Db } from "@app/db";
import * as meeting from "@/app/api/meetings/[id]/route";
import * as meetingActionsRoute from "@/app/api/meetings/[id]/actions/route";
import * as meetingAgenda from "@/app/api/meetings/[id]/agenda/route";
import * as meetingAttach from "@/app/api/meetings/[id]/attach/route";
import * as meetingBrief from "@/app/api/meetings/[id]/brief/route";
import * as meetingDecisions from "@/app/api/meetings/[id]/decisions/route";
import * as meetingFollowUp from "@/app/api/meetings/[id]/follow-up/route";
import * as meetingNotes from "@/app/api/meetings/[id]/notes/route";
import * as meetingAction from "@/app/api/meetings/actions/[id]/route";
import * as meetingDecision from "@/app/api/meetings/decisions/[id]/route";
import * as meetingNote from "@/app/api/meetings/notes/[id]/route";
import * as meetingTemplate from "@/app/api/meetings/templates/[id]/route";

/** One of everything in the meetings area, for the isolation test. `put` is that test's own row maker. */
export async function meetingFixtures(put: (table: string, values: Record<string, unknown>) => Promise<string>, accountId: string, db: Db) {
  const [start, end] = [new Date("2030-04-01T09:00:00Z"), new Date("2030-04-01T10:00:00Z")];
  const own = (id: string, title: string) => put("meetings", { id, mail_account_id: accountId, origin: "own", title, starts_at: start, ends_at: end });
  const meetingId = await own("mtg_private", "Private meeting");
  const meetingTarget = await own("mtg_private_two", "Private target");
  const brief = await put("meeting_briefs", { id: "brf_private", mail_account_id: accountId, meeting_id: meetingId, status: "done" });
  await put("meeting_recordings", { id: "rec_private", mail_account_id: accountId, meeting_id: meetingId, source: "call", status: "done", seconds: 60, overview: "Private summary" });
  await put("meeting_recordings", { id: "rec_private_open", mail_account_id: accountId, meeting_id: meetingId, source: "room" });
  await db.query("insert into meeting_lines (recording_id, track, at_ms, long_ms, text) values ('rec_private', 'them', 1000, 2000, 'Private words')");
  return {
    meetingRecording: "rec_private", meetingRecordingOpen: "rec_private_open",
    meetingId, meetingTarget, meetingBriefId: brief,
    meetingNote: await put("meeting_notes", { id: "note_private", meeting_id: meetingId, body: "Private note" }),
    meetingDecision: await put("meeting_decisions", { id: "dec_private", meeting_id: meetingId, text: "Private decision" }),
    meetingAction: await put("meeting_actions", { id: "act_private", meeting_id: meetingId, text: "Private action" }),
    meetingTemplate: await put("meeting_templates", { id: "mtt_private", mail_account_id: accountId, name: "Private template" }),
  };
}

export const OWN_MEETING = { title: "Taken over", day: "2030-01-01", startTime: "09:00", endTime: "10:00", location: "", people: ["dana@supplier.test"] };
const ACTION = { text: "Taken over", owner: { kind: "us" }, dueOn: null };
/** Reads and refusable changes first, deletions last. */
export const MEETING_ATTEMPTS: { name: string; module: object; method: string; id: keyof Awaited<ReturnType<typeof meetingFixtures>>; body?: unknown; url?: string }[] = [
  { name: "meeting preparation state", module: meetingBrief, method: "GET", id: "meetingId" },
  { name: "meeting follow-ups", module: meetingFollowUp, method: "GET", id: "meetingId" },
  { name: "meeting change", module: meeting, method: "PUT", id: "meetingId", body: OWN_MEETING },
  { name: "meeting note add", module: meetingNotes, method: "POST", id: "meetingId", body: { body: "Taken over" } },
  { name: "meeting agenda", module: meetingAgenda, method: "PUT", id: "meetingId", body: { items: [{ text: "Taken over", minutes: null, done: false }], seen: [] } },
  { name: "meeting decision add", module: meetingDecisions, method: "POST", id: "meetingId", body: { text: "Taken over" } },
  { name: "meeting action item add", module: meetingActionsRoute, method: "POST", id: "meetingId", body: ACTION },
  { name: "meeting preparation", module: meetingBrief, method: "POST", id: "meetingId" },
  { name: "meeting follow-up draft", module: meetingFollowUp, method: "POST", id: "meetingId", body: { to: ["x@supplier.test"], cc: [], subject: "Taken over", body: "Taken over" } },
  { name: "note change", module: meetingNote, method: "PUT", id: "meetingNote", body: { body: "Taken over", version: 1 } },
  { name: "decision change", module: meetingDecision, method: "PATCH", id: "meetingDecision", body: { text: "Taken over" } },
  { name: "action item change", module: meetingAction, method: "PATCH", id: "meetingAction", body: { done: true } },
  { name: "template change", module: meetingTemplate, method: "PUT", id: "meetingTemplate", body: { name: "Taken over", about: "", items: [{ text: "Taken over", minutes: null }] } },
  { name: "recording state", module: recording, method: "GET", id: "meetingRecording" },
  { name: "recording piece", module: recordingPieces, method: "POST", id: "meetingRecordingOpen", url: "/api/meetings/recordings/x/pieces?track=room&at=0&long=900", body: { text: "Taken over" } },
  { name: "recording finish", module: recordingFinish, method: "POST", id: "meetingRecordingOpen", body: { seconds: 5 } },
  { name: "recording notes again", module: recordingNotes, method: "POST", id: "meetingRecording" },
  { name: "recording speaker", module: recordingSpeaker, method: "PUT", id: "meetingRecording", body: { track: "them", atMs: 1000, name: "Taken over", everywhere: true } },
  { name: "meeting reminder switch", module: meetingRecord, method: "PUT", id: "meetingId", body: { on: true } },
  { name: "recording delete", module: recording, method: "DELETE", id: "meetingRecording" },
  { name: "note away", module: meetingNote, method: "DELETE", id: "meetingNote" },
  { name: "note back", module: meetingNote, method: "POST", id: "meetingNote" },
  { name: "decision delete", module: meetingDecision, method: "DELETE", id: "meetingDecision" },
  { name: "action item delete", module: meetingAction, method: "DELETE", id: "meetingAction" },
  { name: "template delete", module: meetingTemplate, method: "DELETE", id: "meetingTemplate" },
  { name: "preparation delete", module: meetingBrief, method: "DELETE", id: "meetingId" },
  { name: "meeting put with another", module: meetingAttach, method: "POST", id: "meetingId", body: { to: "mtg_private_two" } },
  { name: "meeting delete", module: meeting, method: "DELETE", id: "meetingTarget" },
];
