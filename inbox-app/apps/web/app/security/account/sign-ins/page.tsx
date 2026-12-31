import { getDb, listSignIns, openDeviceNotices, SECURITY_LOG_MONTHS, type SignIn } from "@app/db";
import { HelpLink } from "@/components/help/HelpLink";
import { DeviceAnswer } from "@/components/security/Actions";
import { SecurityHeader } from "@/components/security/Headers";
import { METHOD, plural } from "@/components/security/words";
import { Badge, Card, DateTime, EmptyState, Grow, LinkButton, Pagination, RelativeTime, Row, Section, Stack, Timeline, TimelineItem } from "@/components/ui";
import { currentSession } from "@/lib/account";
import { describeUserAgent } from "@/lib/auth/policy";

export const dynamic = "force-dynamic";
export const metadata = { title: "Sign-ins · Inbox app" };
const PAGE = 30;

function words(entry: SignIn): { title: string; tone: "good" | "warn" | "bad" | "neutral"; icon: "user" | "alert" | "lock" } {
  if (entry.kind === "code_refused") return { title: "Wrong code", tone: "warn", icon: "alert" };
  if (entry.kind === "locked") return { title: "Too many wrong codes: codes refused for a while", tone: "bad", icon: "lock" };
  return { title: "Signed in", tone: entry.live ? "good" : "neutral", icon: "user" };
}

export default async function SignInsPage({ searchParams }: { searchParams: Promise<{ page?: string }> }) {
  const session = await currentSession();
  if (!session) return null;
  const page = Math.max(1, Math.min(1000, Number((await searchParams).page) || 1));
  const db = getDb();
  const [{ rows, total }, notices] = await Promise.all([listSignIns(db, session.user.id, { limit: PAGE, offset: (page - 1) * PAGE }), openDeviceNotices(db, session.user.id)]);
  return (
    <>
      <SecurityHeader title="Sign-ins" description={`Every sign-in to your account in the last ${SECURITY_LOG_MONTHS} months, and every wrong code.`} actions={<><HelpLink article="sign-in-history" /><LinkButton href="/accounts/sessions" icon="lock">Signed-in devices</LinkButton></>} />
      <Stack gap={6}>
        {notices.length > 0 && (
          <Section title={notices.length === 1 ? "Was this you?" : "Were these you?"} description="A browser this account had not signed in from before. Private windows and cleared cookies look new too.">
            <Stack gap={3}>
              {notices.map((notice) => (
                <Card key={notice.id} tone="warn"><Row align="start" gap={3}><Grow style={{ flexBasis: 220 }}><strong>{describeUserAgent(notice.userAgent)}</strong><div className="ui-muted"><DateTime value={notice.at} /></div></Grow><DeviceAnswer id={notice.id} device={describeUserAgent(notice.userAgent)} /></Row></Card>
              ))}
            </Stack>
          </Section>
        )}
        <Card title="History" footer={<Pagination page={page} pageCount={Math.max(1, Math.ceil(total / PAGE))} hrefFor={(to) => `/security/account/sign-ins?page=${to}`} summary={plural(total, "entry", "entries")} />}>
          {rows.length === 0 ? <EmptyState compact icon="clock" title="Nothing here yet" description="Sign-ins from before this history existed are not listed. Your next one is." /> : (
            <Timeline>
              {rows.map((entry) => {
                const { title, tone, icon } = words(entry);
                return (
                  <TimelineItem key={entry.id} title={<>{title}{entry.sessionId === session.id && <> <Badge tone="accent">This device</Badge></>}{entry.newDevice && <> <Badge tone="info">New device</Badge></>}{entry.live && entry.sessionId !== session.id && <> <Badge tone="good">Still signed in</Badge></>}</>} time={<RelativeTime value={entry.at} />} tone={tone} icon={icon}>
                    {describeUserAgent(entry.userAgent)} · {METHOD[entry.method] ?? entry.method}{entry.secondStep === "code" ? " and a code" : entry.secondStep === "recovery" ? " and a recovery code" : ""}
                  </TimelineItem>
                );
              })}
            </Timeline>
          )}
        </Card>
        <p className="ui-muted" style={{ margin: 0 }}>The app does not store where you were or your IP address, so it cannot show a place. New devices are pointed out here, not by email.</p>
      </Stack>
    </>
  );
}
