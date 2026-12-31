import type { Company, Owes, PersonTag, TimelineEntry } from "@app/db";
import Link from "next/link";
import { Badge, EmptyState, Row, Timeline, TimelineItem, type IconName, type Tone } from "@/components/ui";
import { dayTime, daysSince } from "./format";

/** Small pieces used on several people and leads screens. No state, so they work on the server too. */

export const TagList = ({ tags }: { tags: PersonTag[] }) => (tags.length === 0 ? null : <Row gap={1}>{tags.map((tag) => <Badge key={tag.id} tone={tag.tone as Tone}>{tag.name}</Badge>)}</Row>);

/** Who owes whom an answer, from reply tracking. */
export function OwesBadge({ owes, link }: { owes: Owes | null; link?: boolean }) {
  if (!owes) return null;
  const badge = <Badge tone={owes.by === "you" ? "warn" : "info"} icon={owes.by === "you" ? "reply" : "clock"}>{owes.by === "you" ? "Waits for you" : "You wait"} {daysSince(owes.since)}</Badge>;
  return link ? <Link href={`/replies/${encodeURIComponent(owes.replyId)}`} title={owes.subject}>{badge}</Link> : badge;
}

const LOOK: Record<string, { icon: IconName; tone: Tone; title?: string }> = {
  mail_in: { icon: "inbox", tone: "info", title: "They wrote" }, mail_out: { icon: "send", tone: "neutral", title: "You wrote" }, app_sent: { icon: "zap", tone: "accent" }, note: { icon: "edit", tone: "neutral", title: "Note" },
  step_sent: { icon: "send", tone: "accent" }, step_drafted: { icon: "edit", tone: "warn" }, stage: { icon: "arrow-right", tone: "good" }, lead_created: { icon: "star", tone: "good" }, sequence_started: { icon: "clock", tone: "accent" }, sequence_stopped: { icon: "x-circle", tone: "neutral" },
  sequence_held: { icon: "alert", tone: "bad" }, merged: { icon: "users", tone: "neutral" },
};

/** What happened, newest first. Text from emails is shown as plain text. */
export function History({ entries, tz, empty = "Nothing has happened yet." }: { entries: TimelineEntry[]; tz: string; empty?: string }) {
  if (entries.length === 0) return <EmptyState compact icon="clock" title={empty} />;
  return (
    <Timeline>
      {entries.map((entry) => {
        const look = LOOK[entry.kind] ?? { icon: "dot" as IconName, tone: "neutral" as Tone };
        const text = entry.text || (entry.threadId ? "(no subject)" : "");
        const body = entry.threadId ? <Link href={`/mail/thread/${encodeURIComponent(entry.threadId)}`}>{text}</Link> : text;
        return (
          <TimelineItem key={entry.id} icon={look.icon} tone={look.tone} title={look.title ? `${entry.automatic ? "An automatic reply came" : look.title}` : body} time={dayTime(entry.at, tz)}>
            {look.title && <div style={{ overflowWrap: "anywhere", whiteSpace: entry.kind === "note" ? "pre-wrap" : undefined }}>{body}</div>}
            {(entry.by || entry.enrollmentId) && (
              <Row gap={2} className="ui-muted">
                {entry.by && <span>{entry.by}</span>}
                {entry.enrollmentId && <Link href={`/leads/sequences/people/${entry.enrollmentId}`}>See their sequence</Link>}
              </Row>
            )}
          </TimelineItem>
        );
      })}
    </Timeline>
  );
}

export const companyMeta = (company: Pick<Company, "domain" | "source">) => company.domain ?? "No domain";
export const SOURCE_WORDS: Record<string, string> = { mail: "From your mail", manual: "Added by hand", import: "From an import", lead: "Came in as a lead", sample: "Sample data" };
