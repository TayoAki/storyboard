import { getDb, handledSince, listMailThreads } from "@app/db";
import Link from "next/link";
import { redirect } from "next/navigation";
import { oneEach, tryPage } from "@/components/mail/server";
import { mailHref, senderNames } from "@/components/mail/types";
import { filtersToQuery, parseFilters } from "@/components/activity/filters";
import { Badge, Card, ErrorState, Icon, LinkButton, PageHeader, RelativeTime, Row, Stack, type IconName } from "@/components/ui";
import { currentAccount } from "@/lib/account";
import { navBadges, type BadgeKey } from "@/lib/nav-badges";
import "@/components/today/today.css";

export const dynamic = "force-dynamic";
export const metadata = { title: "Today · Inbox app" };

const SHOWN = 7;
/** What may be waiting for the person, the most pressing first. Anything with a zero is left out. */
const WAITING: { badge: BadgeKey; href: string; icon: IconName }[] = [
  { badge: "failures", href: "/failures", icon: "alert" },
  { badge: "review", href: "/review", icon: "check-circle" },
  { badge: "replies", href: "/replies", icon: "reply" },
  { badge: "tasks", href: "/tasks", icon: "check" },
  { badge: "meetingActions", href: "/meetings", icon: "users" },
  { badge: "bookings", href: "/calendar/booking", icon: "calendar" },
  { badge: "mentions", href: "/team", icon: "users" },
  { badge: "outbox", href: "/mail/compose/outbox", icon: "send" },
];
const emails = (count: number) => `${count.toLocaleString("en")} ${count === 1 ? "email" : "emails"}`;

/** Where a person starts: what needs them, the new mail, and what was done without them. */
export default async function TodayPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const account = await currentAccount();
  if (!account) return null;
  // The activity list used to be here: saved links to it go on working.
  const old = filtersToQuery(parseFilters(oneEach(await searchParams)));
  if (old) redirect(`/activity?${old}`);

  const db = getDb();
  const [badges, handled, { page, failed }] = await Promise.all([
    navBadges(account.id).catch(() => ({}) as Awaited<ReturnType<typeof navBadges>>),
    handledSince(db, account.id, new Date(Date.now() - 86_400_000)),
    tryPage(() => listMailThreads(db, account, { view: "inbox", unreadOnly: true, limit: SHOWN })),
  ]);
  const waiting = WAITING.flatMap((entry) => { const badge = badges[entry.badge]; return badge && badge.count > 0 ? [{ ...entry, ...badge }] : []; });

  return (
    <>
      <PageHeader title="Today" description="What needs you, what is new, and what was done for you." />
      <Stack gap={5}>
        {waiting.length > 0 ? (
          <ul className="today-waiting" aria-label="Waiting for you">
            {waiting.map((entry) => (
              <li key={entry.badge}>
                <Link href={entry.href} data-tone={entry.tone}>
                  <Icon name={entry.icon} size={18} />
                  <strong>{entry.count.toLocaleString("en")}</strong>
                  <span>{entry.label}</span>
                  <Icon name="chevron-right" size={16} className="today-go" />
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <p className="today-clear"><Icon name="check-circle" size={18} /> Nothing is waiting for you.</p>
        )}

        <Card
          flush title="New mail"
          actions={<Row gap={2}>{page && page.threads.length > 1 && <LinkButton size="sm" variant="primary" icon="zap" href="/mail/focus">Go through it one by one</LinkButton>}<LinkButton size="sm" href="/mail">Open the inbox</LinkButton></Row>}
        >
          {failed || !page ? (
            <div style={{ padding: "var(--s-4)" }}><ErrorState title="Your mail could not be loaded" message="The mailbox could not be read just now." action={<LinkButton href="/">Try again</LinkButton>} /></div>
          ) : page.threads.length === 0 ? (
            <p className="today-empty">No unread mail in your inbox.</p>
          ) : (
            <ul className="today-mail">
              {page.threads.map((thread) => (
                <li key={thread.threadId}>
                  <Link href={mailHref({ view: "inbox" }, thread.threadId)}>
                    <span className="today-who">{senderNames(thread.participants)}</span>
                    <span className="today-what"><strong>{thread.subject || "(no subject)"}</strong>{thread.snippet && <span className="ui-muted"> {thread.snippet}</span>}</span>
                    <span className="ui-muted today-when"><RelativeTime value={thread.latestAt} /></span>
                  </Link>
                </li>
              ))}
              {page.nextCursor && <li className="today-more"><Link href="/mail?unread=1">See all unread mail</Link></li>}
            </ul>
          )}
        </Card>

        <Card flush title="Done for you in the last 24 hours" actions={<LinkButton size="sm" href="/activity" icon="activity">All activity</LinkButton>}>
          {handled.rules.length === 0 ? (
            <p className="today-empty">{handled.looked === 0 ? "No new mail came in." : `Your rules left ${handled.looked === 1 ? "the one new email" : `all ${handled.looked} new emails`} alone.`}</p>
          ) : (
            <ul className="today-rules">
              {handled.rules.map((rule) => (
                <li key={rule.ruleId ?? rule.ruleName}>
                  <span><strong>{rule.ruleName}</strong> <span className="ui-muted">handled {emails(rule.emails)}</span></span>
                  <Link href={`/activity?${new URLSearchParams({ ...(rule.ruleId ? { rule: rule.ruleId } : {}), ...(rule.undoable ? { undoable: "1" } : {}) })}`}>{rule.undoable ? "See or undo" : "See them"}</Link>
                </li>
              ))}
              {handled.looked > handled.emails && <li className="ui-muted">{emails(handled.looked - handled.emails)} left alone <Badge>in your inbox</Badge></li>}
            </ul>
          )}
        </Card>
      </Stack>
    </>
  );
}
