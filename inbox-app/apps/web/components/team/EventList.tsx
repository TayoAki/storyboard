import type { TeamEvent } from "@app/db";
import Link from "next/link";
import { RelativeTime, Timeline, TimelineItem } from "@/components/ui";
import { eventWords, teamThreadHref } from "./text";

/** Lines of the team log. `linkThreads` is off on the conversation's own page. */
export function EventList({ events, linkThreads = true }: { events: TeamEvent[]; linkThreads?: boolean }) {
  return (
    <Timeline>
      {events.map((event) => {
        const words = eventWords(event);
        return (
          <TimelineItem key={event.id} title={words.title} time={<RelativeTime value={event.at} />} tone={words.tone} icon={words.icon}>
            {words.detail}
            {linkThreads && event.threadId && <>{words.detail ? " · " : ""}<Link href={teamThreadHref(event.threadId)}>Open the conversation</Link></>}
          </TimelineItem>
        );
      })}
    </Timeline>
  );
}
