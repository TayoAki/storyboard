import { clock, dayLabel, lengthLabel, wallParts } from "@app/core";
import type { FoundRecording, Meeting } from "@app/db";
import Link from "next/link";
import { Badge, Card } from "@/components/ui";
import { People } from "@/components/meetings/MeetingList";

export const STATUS: Record<FoundRecording["status"], { text: string; tone: "info" | "bad" } | null> = { recording: { text: "Not finished", tone: "info" }, queued: { text: "Writing the notes", tone: "info" }, working: { text: "Writing the notes", tone: "info" }, failed: { text: "No notes", tone: "bad" }, done: null };

/** Recorded meetings, newest first. */
export function RecordedList({ recordings, meetings, zone, title, actions, footer }: { recordings: FoundRecording[]; meetings: Map<string, Meeting>; zone: string; title?: string; actions?: React.ReactNode; footer?: React.ReactNode }) {
  return (
    <Card flush title={title} actions={actions} footer={footer}>
      <ul className="rec-list">
        {recordings.map((one) => {
          const meeting = meetings.get(one.meetingId);
          const { day, time } = wallParts(one.startedAt, zone);
          const status = STATUS[one.status];
          return (
            <li key={one.id}>
              <div>
                <Link href={`/meetings/recorded/${one.id}${one.hit ? `#at-${one.hit.atMs}` : ""}`}><strong>{meeting?.title ?? "Meeting"}</strong></Link>
                <div className="ui-muted">{dayLabel(day)}, {time}, {lengthLabel(one.seconds)}{meeting && meeting.people.length > 0 && <>, with <People meeting={meeting} /></>}</div>
                {one.hit ? <p>{clock(one.hit.atMs)} “{one.hit.text}”</p> : one.overview && <p>{one.overview}</p>}
              </div>
              {status && <Badge tone={status.tone}>{status.text}</Badge>}
              {one.actions > 0 && <Badge>{one.actions} {one.actions === 1 ? "action item" : "action items"}</Badge>}
            </li>
          );
        })}
      </ul>
    </Card>
  );
}
