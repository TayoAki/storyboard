import { getDb, listMyActivity, MY_AREAS, SECURITY_LOG_MONTHS, type MyArea } from "@app/db";
import { SecurityHeader } from "@/components/security/Headers";
import { AREA, myEventWords, plural } from "@/components/security/words";
import { Card, DateTime, EmptyState, LinkButton, Pagination, Row, Stack, Timeline, TimelineItem } from "@/components/ui";
import { currentSession } from "@/lib/account";

export const dynamic = "force-dynamic";
export const metadata = { title: "What you did · Security · Inbox app" };
const PAGE = 40;

export default async function LogPage({ searchParams }: { searchParams: Promise<{ page?: string; area?: string }> }) {
  const session = await currentSession();
  if (!session) return null;
  const query = await searchParams;
  const page = Math.max(1, Math.min(1000, Number(query.page) || 1));
  const area = MY_AREAS.includes(query.area as MyArea) ? (query.area as MyArea) : undefined;
  const { rows, total } = await listMyActivity(getDb(), session.user.id, { area, limit: PAGE, offset: (page - 1) * PAGE });
  const href = (next: MyArea | undefined, to = 1) => `/security/account/log${next || to > 1 ? `?${new URLSearchParams({ ...(next ? { area: next } : {}), ...(to > 1 ? { page: String(to) } : {}) })}` : ""}`;
  return (
    <>
      <SecurityHeader title="What you did" description="Changes made in your name, across your mailboxes. If a line is not yours, sign out your other devices." actions={<LinkButton href="/accounts/sessions" icon="lock">Signed-in devices</LinkButton>} />
      <Stack gap={4}>
        <nav aria-label="Kinds of change"><Row>{[undefined, ...MY_AREAS].map((entry) => <LinkButton key={entry ?? "all"} size="sm" variant={entry === area ? "primary" : "secondary"} href={href(entry)}>{entry ? AREA[entry]! : "All"}</LinkButton>)}</Row></nav>
        <Card footer={<Pagination page={page} pageCount={Math.max(1, Math.ceil(total / PAGE))} hrefFor={(to) => href(area, to)} summary={plural(total, "entry", "entries")} />}>
          {rows.length === 0 ? <EmptyState compact icon="activity" title="Nothing here yet" description={area ? "Try another kind." : "What you change from now on is listed here."} /> : (
            <Timeline>
              {rows.map((event) => {
                const words = myEventWords(event);
                return <TimelineItem key={`${event.area}-${event.id}`} title={<span style={{ overflowWrap: "anywhere" }}>{words.title}</span>} time={<DateTime value={event.at} />} tone={words.tone} icon={words.icon}><span style={{ overflowWrap: "anywhere" }}>{words.detail}</span></TimelineItem>;
              })}
            </Timeline>
          )}
        </Card>
        <p className="ui-muted" style={{ margin: 0 }}>Account entries are removed after {SECURITY_LOG_MONTHS} months. The others stay as long as the mailbox does. Changes made with an API key are in the key’s own log.</p>
      </Stack>
    </>
  );
}
