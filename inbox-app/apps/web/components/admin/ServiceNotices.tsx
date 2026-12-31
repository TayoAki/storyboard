import { currentAnnouncements, flagOn, getDb, mailboxPause } from "@app/db";
import { cookies } from "next/headers";
import { Banner, DateTime, Stack } from "@/components/ui";
import { AnnouncementBanner } from "./AnnouncementBanner";
import { parseSeen, SEEN_COOKIE } from "./seen";

/**
 * What the operator has to tell the customer: that this mailbox is paused, and
 * announcements. Mount once in app/layout.tsx above {children}. A database that
 * does not answer means no notices, never a broken screen.
 */
export async function ServiceNotices({ mailboxId }: { mailboxId: string | undefined }) {
  try {
    const db = getDb();
    const [pause, show] = await Promise.all([mailboxId ? mailboxPause(db, mailboxId) : null, mailboxId ? flagOn(db, "service-announcements", mailboxId) : true]);
    const seen = parseSeen((await cookies()).get(SEEN_COOKIE)?.value);
    const news = show ? (await currentAnnouncements(db)).filter((entry) => !seen.includes(entry.id)) : [];
    if (!pause && news.length === 0) return null;
    return (
      <Stack gap={3} style={{ marginBottom: "var(--s-4)" }}>
        {pause && (
          <Banner tone="warn" title="This mailbox is paused">
            {pause.message} Since <DateTime value={pause.since} />, nothing new is started for it. What is waiting is kept and continues when the pause ends.
          </Banner>
        )}
        {news.map((entry) => <AnnouncementBanner key={entry.id} id={entry.id} title={entry.title} body={entry.body} tone={entry.tone} />)}
      </Stack>
    );
  } catch {
    return null;
  }
}
