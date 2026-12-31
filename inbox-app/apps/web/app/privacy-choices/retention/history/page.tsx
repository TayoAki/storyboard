import { getDb, listRetentionRuns, RETENTION_KINDS, type RetentionRun } from "@app/db";
import { PrivacyHeader } from "@/components/security/Headers";
import { Badge, Card, DateTime, EmptyState, LinkButton, SimpleTable } from "@/components/ui";
import { currentMember } from "@/lib/account";

export const dynamic = "force-dynamic";
export const metadata = { title: "Past removals · Privacy choices · Inbox app" };

const STATUS: Record<string, { label: string; tone: "good" | "info" | "warn" | "bad" }> = {
  queued: { label: "Waiting", tone: "info" }, running: { label: "Under way", tone: "info" }, done: { label: "Done", tone: "good" }, failed: { label: "Failed", tone: "bad" }, stopped: { label: "Stopped by you", tone: "warn" },
};
const titleOf = (run: RetentionRun) => RETENTION_KINDS.find((kind) => kind.id === run.kind)?.title ?? run.kind;

export default async function RemovalsPage() {
  const member = await currentMember();
  const runs = member ? await listRetentionRuns(getDb(), member.account.id, 100) : [];
  return (
    <>
      <PrivacyHeader title="Past removals" description="What was removed because of its age, and who asked: you, or the daily job. The last hundred." />
      {runs.length === 0 ? <EmptyState icon="clock" title="Nothing has been removed" description="Removals appear here once you turn one on or start one yourself." action={<LinkButton href="/privacy-choices/retention">How long to keep</LinkButton>} /> : (
        <Card flush>
          <SimpleTable caption="Past removals" columns={[{ header: "When" }, { header: "Records" }, { header: "Older than" }, { header: "Removed", align: "right" }, { header: "Result" }]} rows={runs.map((run) => ({
            key: run.id,
            cells: [
              <DateTime key="at" value={run.createdAt} />, <>{titleOf(run)}<div className="ui-muted">{run.trigger === "now" ? "Started by hand" : "Daily job"}</div></>, <DateTime key="cutoff" value={run.cutoff} dateOnly />,
              run.expected !== null && run.expected !== run.removed ? `${run.removed} of ${run.expected}` : run.removed,
              <div key="status"><Badge tone={STATUS[run.status]?.tone}>{STATUS[run.status]?.label ?? run.status}</Badge>{run.status === "failed" && <div className="ui-muted">What was left goes with the next removal.</div>}</div>,
            ],
          }))} />
        </Card>
      )}
    </>
  );
}
