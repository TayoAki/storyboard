import { countSequencesWaiting, getDb, upcomingSteps } from "@app/db";
import Link from "next/link";
import { LeadsNav, SequencesNav } from "@/components/leads/LeadsNav";
import { dayTime, plural } from "@/components/people/format";
import { timezoneOf } from "@/components/people/page-data";
import { Badge, Card, EmptyState, Grow, PageHeader, Row, Section, Stack } from "@/components/ui";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";
const DAYS = 14;

/** What the sequences do in the next two weeks, day by day. */
export default async function UpcomingPage() {
  const account = await currentAccount();
  if (!account) return null;
  const db = getDb();
  const [{ steps, total }, waiting, tz] = await Promise.all([upcomingSteps(db, account.id, DAYS), countSequencesWaiting(db, account.id), timezoneOf(account)]);
  const heading = new Intl.DateTimeFormat("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: tz });
  const groups = new Map<string, typeof steps>();
  for (const step of steps) groups.set(heading.format(step.at), [...(groups.get(heading.format(step.at)) ?? []), step]);
  return (
    <>
      <PageHeader title="Coming up" description={`What your sequences do in the next ${DAYS} days, if nobody answers. Each time is the earliest: sending hours and daily limits can move it.`} />
      <LeadsNav />
      <SequencesNav waiting={waiting} />
      {steps.length === 0 ? <EmptyState icon="calendar" title="Nothing is coming up" description="Switch a sequence on and add people to it." /> : (
        <Stack gap={5}>
          {[...groups].map(([day, list]) => (
            <Section key={day} title={day}>
              <Card>
                <Stack gap={3} as="ul" style={{ listStyle: "none", margin: 0, padding: 0 }}>
                  {list.map(({ enrollment, at, mode, subject }) => (
                    <li key={enrollment.id}>
                      <Row gap={3} align="start"><span style={{ minWidth: 50 }}>{dayTime(at, tz).split(", ").at(-1)}</span><Grow style={{ flexBasis: 200 }}><Link href={`/leads/sequences/people/${enrollment.id}`}>{enrollment.name ?? enrollment.email}</Link><div className="ui-muted">{enrollment.sequenceName}, step {enrollment.position}: {subject}</div></Grow><Badge tone={mode === "send" ? "accent" : "neutral"}>{mode === "send" ? "Sends by itself" : "Makes a draft"}</Badge></Row>
                    </li>
                  ))}
                </Stack>
              </Card>
            </Section>
          ))}
          {total > steps.length && <p className="ui-muted">and {plural(total - steps.length, "more step")} after these.</p>}
        </Stack>
      )}
    </>
  );
}
