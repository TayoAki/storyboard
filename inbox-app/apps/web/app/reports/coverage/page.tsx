import { factsTotal, listReportPasses, type ReportPass } from "@app/db";
import Link from "next/link";
import { AutoRefresh } from "@/components/Buttons";
import { openReport } from "@/components/reports/context";
import { ScanControls } from "@/components/reports/controls";
import { count, dayOf, plural, when } from "@/components/reports/format";
import { isReading, ReportHead, ReportsOff } from "@/components/reports/frame";
import { Alert, Badge, Card, DescriptionList, Section, SimpleTable, Stack } from "@/components/ui";

export const dynamic = "force-dynamic";

const STATUS = { queued: ["Waiting", "info"], running: ["Reading", "info"], done: ["Finished", "good"], cancelled: ["Stopped", "neutral"], failed: ["Failed", "bad"] } as const;
const active = (pass: ReportPass | null | undefined) => pass?.status === "queued" || pass?.status === "running";

export default async function CoveragePage() {
  const context = await openReport();
  if (!context) return null;
  if ("off" in context) return <ReportsOff sandbox={context.account.provider === "sandbox"} />;
  const { db, account, state, pass } = context;
  const [total, passes, gaps] = await Promise.all([factsTotal(db, account.id), listReportPasses(db, account.id), db.query<{ thread_id: string; latest_at: Date | null; error: string; tries: number }>("select thread_id, latest_at, error, tries from report_gaps where mail_account_id = $1 order by latest_at desc nulls last limit 20", [account.id])]);
  const zone = state.timezone;
  const updating = passes.some((item) => item.kind === "update" && active(item));
  const reading = isReading(context) ? "running" : pass && ["cancelled", "failed"].includes(pass.status) ? "stopped" : "finished";
  return (
    <>
      {updating && !isReading(context) && <AutoRefresh />}
      <ReportHead title="What the reports cover" description="Which mail has been read, and how up to date it is." context={context} period={false} />
      <Stack gap={5}>
        {account.status !== "active" && <Alert tone="warn" title="The mailbox is not connected">Nothing new can be read until it is connected again.</Alert>}
        {pass?.status === "failed" && <Alert tone="bad" title="Reading your past mail stopped">{pass.error} What was read is kept. You can carry on from there.</Alert>}
        {context.range.stale && !isReading(context) && <Alert tone="warn" title="The regular check is overdue">The newest mail may be missing. The check normally runs every four hours.</Alert>}
        <Card title="At the moment">
          <DescriptionList items={[
            { term: "Complete from", detail: state.completeAll ? `The beginning${total.oldest ? `: your first email is from ${dayOf(total.oldest, zone)}` : ""}` : state.completeSince ? `The day after ${dayOf(state.completeSince, zone)}. Older mail has not all been read.` : "Nothing has been read yet" },
            { term: "Up to date as of", detail: `${when(state.caughtUpAt, zone)}. Mail that arrives later is added as it comes in.` },
            { term: "Emails known", detail: `${count(total.messages)} in ${plural(total.conversations, "conversation")}${total.self ? `, of which ${count(total.self)} to yourself, which are not counted` : ""}` },
            { term: "Could not be opened", detail: state.gaps === 0 ? "None" : `${plural(state.gaps, "conversation")}. The app tries again every few hours.` },
            { term: "Days and hours", detail: `${zone.replace(/_/g, " ")} time` },
          ]} />
        </Card>
        <Card title="Read more" description="Reading does not change anything in your mailbox."><ScanControls reading={reading} updating={updating} /></Card>
        {gaps.length > 0 && (
          <Section title="Conversations that could not be opened">
            <SimpleTable caption="Conversations that could not be opened" columns={[{ header: "Latest email" }, { header: "Tried", align: "right" }, { header: "What the mail service said" }]} rows={gaps.map((gap) => ({ key: gap.thread_id, cells: [gap.latest_at ? when(gap.latest_at, zone) : "Unknown", plural(gap.tries, "time"), <span key="e" style={{ overflowWrap: "anywhere" }}>{gap.error}</span>] }))} />
          </Section>
        )}
        <Section title="Reading so far" description="Newest first.">
          <SimpleTable caption="Passes over the mailbox" columns={[{ header: "Started" }, { header: "What" }, { header: "Conversations", align: "right" }, { header: "New emails", align: "right" }, { header: "Back to", align: "right" }, { header: "Result" }]}
            rows={passes.map((item) => ({ key: item.id, cells: [when(item.startedAt, zone), item.kind === "history" ? "Past mail" : "Check for missed mail", count(item.conversations), count(item.added), item.reached ? dayOf(item.reached, zone) : "–", <Badge key="s" tone={STATUS[item.status][1]}>{STATUS[item.status][0]}</Badge>] }))} />
        </Section>
        <div className="ui-muted"><Link href="/reports/definitions#coverage">What “covered” means</Link> · <Link href="/reports/settings">Turn reports off</Link></div>
      </Stack>
    </>
  );
}
