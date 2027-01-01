import { dayLabel, meetingHref, wallParts } from "@app/core";
import type { Meeting } from "@app/db";
import Link from "next/link";
import { Badge, Card } from "@/components/ui";
import { dayIn, personName } from "./load";
import styles from "./meetings.module.css";

const plural = (count: number, one: string, more = `${one}s`) => `${count} ${count === 1 ? one : more}`;

/** What is there for a meeting, in small print. */
export function MeetingBadges({ meeting }: { meeting: Meeting }) {
  const { counts } = meeting;
  return (
    <>
      {meeting.state === "gone" && <Badge tone="warn">Not in your calendar any more</Badge>}
      {counts.recorded && <Badge tone="info">Recorded</Badge>}
      {counts.notes > 0 && <Badge>{plural(counts.notes, "note")}</Badge>}
      {counts.agenda > 0 && <Badge>Agenda</Badge>}
      {counts.decisions > 0 && <Badge>{plural(counts.decisions, "decision")}</Badge>}
      {counts.openActions > 0 && <Badge tone="info">{plural(counts.openActions, "open action item")}</Badge>}
      {counts.briefed && <Badge>Prepared</Badge>}
    </>
  );
}
export function People({ meeting, max = 3 }: { meeting: Meeting; max?: number }) {
  if (meeting.people.length === 0) return <>Nobody else</>;
  const rest = meeting.people.length - max;
  return (
    <>
      {meeting.people.slice(0, max).map((person, index) => <span key={person.email}>{index > 0 && ", "}<Link href={`/meetings/people/${encodeURIComponent(person.email)}`}>{personName(person)}</Link></span>)}
      {rest > 0 && ` and ${rest} more`}
    </>
  );
}

/** Meetings under their days, in the order given. */
export function MeetingList({ meetings, zone, today, footer }: { meetings: Meeting[]; zone: string; today: string; footer?: React.ReactNode }) {
  const days: { day: string; meetings: Meeting[] }[] = [];
  for (const meeting of meetings) {
    const day = dayIn(meeting, zone);
    if (days.at(-1)?.day === day) days.at(-1)!.meetings.push(meeting);
    else days.push({ day, meetings: [meeting] });
  }
  return (
    <Card flush footer={footer}>
      {days.map(({ day, meetings: list }) => (
        <div key={day} className={styles.day}>
          <div className={styles.dayName}>{day === today ? "Today" : dayLabel(day, day.slice(0, 4) !== today.slice(0, 4))}</div>
          <div>
            {list.map((meeting) => (
              <div key={meeting.ref} className={styles.row}>
                <span className="ui-muted">{meeting.allDay ? "All day" : `${wallParts(meeting.start, zone).time} to ${wallParts(meeting.end, zone).time}`}</span>
                <div>
                  <Link href={meetingHref(meeting.ref)}><strong>{meeting.title}</strong></Link>
                  <div className="ui-muted"><People meeting={meeting} /></div>
                  <div className={styles.meta}><MeetingBadges meeting={meeting} /></div>
                </div>
              </div>
            ))}
          </div>
        </div>
      ))}
    </Card>
  );
}
