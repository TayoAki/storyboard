import { meetingHref } from "@app/core";
import { meetingsInReach, seriesIn } from "@app/db";
import Link from "next/link";
import { MEETING_LINKS } from "@/components/meetings/links";
import { loadAccount, personName, whenLabel } from "@/components/meetings/load";
import styles from "@/components/meetings/meetings.module.css";
import { Badge, Card, EmptyState, PageHeader, SectionNav, SimpleTable } from "@/components/ui";

export const dynamic = "force-dynamic";

/** Meetings that repeat, one line each. */
export default async function SeriesListPage() {
  const base = await loadAccount();
  if (!base) return null;
  const series = seriesIn(await meetingsInReach(base.db, base.account.id));
  return (
    <>
      <PageHeader title="Repeating meetings" eyebrow="Meetings" description="Each one with all its dates, so you can see how a talk went on from one time to the next." />
      <SectionNav label="Meetings" links={MEETING_LINKS} />
      {series.length === 0 ? <EmptyState icon="refresh" title="No repeating meetings" description="A calendar event that repeats and has other people in it appears here." /> : (
        <Card flush>
          <SimpleTable caption="Repeating meetings" columns={[{ header: "Meeting" }, { header: "Last" }, { header: "Next" }, { header: "Written for", align: "right" }, { header: "Open action items", align: "right" }]} rows={series.map((one) => ({ key: one.ref, cells: [
            <><Link href={`/meetings/series/${encodeURIComponent(one.ref)}`}>{one.title}</Link> {one.deleted && <Badge tone="warn">Not in your calendar any more</Badge>}<div className="ui-muted">{one.people.map(personName).join(", ")}</div></>,
            one.last ? <Link className={styles.nowrap} href={meetingHref(one.last.ref)}>{whenLabel(one.last, base.zone)}</Link> : <span className="ui-muted">Not yet</span>,
            one.next ? <Link className={styles.nowrap} href={meetingHref(one.next.ref)}>{whenLabel(one.next, base.zone)}</Link> : <span className="ui-muted">None</span>,
            `${one.written} ${one.written === 1 ? "date" : "dates"}`, one.openActions,
          ] }))} />
        </Card>
      )}
    </>
  );
}
