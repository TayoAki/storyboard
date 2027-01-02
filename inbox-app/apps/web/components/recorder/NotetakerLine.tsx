import { notetakerCanJoin, wallParts, type VisitState } from "@app/core";
import type { CallWithVisit } from "@app/db";
import Link from "next/link";
import { Badge, type Tone } from "@/components/ui";

const NOW: Partial<Record<VisitState, { text: string; tone: Tone }>> = {
  joining: { text: "Notetaker is joining", tone: "info" },
  waiting: { text: "Notetaker waits to be let in", tone: "warn" },
  in_call: { text: "Notetaker is taking notes", tone: "good" },
  ended: { text: "Notes are on their way", tone: "info" },
};
/** Something is going on that changes by itself in a minute or so. */
export const visitMoves = (state: VisitState | undefined) => state !== undefined && state in NOW;

/** What the notetaker is doing about a visit that has begun. */
export function VisitNow({ visit }: { visit: { state: VisitState; why: string | null; recordingId: string | null } }) {
  const now = NOW[visit.state];
  if (now) return <Badge tone={now.tone}>{now.text}</Badge>;
  if (visit.state === "missed") return <span className="ui-muted">No notes: {visit.why}</span>;
  return visit.state === "done" && visit.recordingId ? <Link href={`/meetings/recorded/${visit.recordingId}`}>Read the notes</Link> : null;
}

/** One line under a coming call: who records it. Empty when nobody does. */
export function NotetakerLine({ call, zone }: { call: CallWithVisit; zone: string }) {
  if (call.visit && (visitMoves(call.visit.state) || ["missed", "done"].includes(call.visit.state))) return <div><VisitNow visit={call.visit} /></div>;
  if (call.joins) return <div className="ui-muted">The notetaker joins at {wallParts(call.meeting.start, zone).time}</div>;
  if (!call.offered) return null;
  return <div className="ui-muted">{call.link && !notetakerCanJoin(call.link) ? "The notetaker cannot join this kind of call. You are reminded to record it." : "You are reminded to record it"}</div>;
}
