import { getDb, listAdminLog, listFlags, type LogEntry } from "@app/db";
import { notFound } from "next/navigation";
import { AdminHeader } from "@/components/admin/AdminHeader";
import { FlagForm } from "@/components/admin/FlagForm";
import { ReasonButton } from "@/components/admin/ReasonButton";
import { requireOperator } from "@/components/admin/server";
import { count } from "@/components/admin/text";
import { DateTime, Grid, Section, Stack, StatCard, Timeline, TimelineItem } from "@/components/ui";

export const dynamic = "force-dynamic";
export const metadata = { title: "Flag · Admin" };

type Said = { enabled: boolean; rollout: number; on: string[]; off: string[] } | "default" | undefined;
const say = (state: Said) => {
  if (!state) return "not recorded";
  if (state === "default") return "the default";
  const chosen = state.on.length + state.off.length;
  return `${state.enabled ? `on for ${state.rollout}%` : "off"}${chosen ? `, ${chosen} chosen one by one` : ""}`;
};
const change = (entry: LogEntry) => `From ${say(entry.detail.before)} to ${say(entry.detail.after)}`;

export default async function AdminFlagPage({ params }: { params: Promise<{ key: string }> }) {
  await requireOperator();
  const db = getDb();
  const { key } = await params;
  const flag = (await listFlags(db)).find((entry) => entry.key === key);
  if (!flag) notFound();
  const history = await listAdminLog(db, { kind: "flag", target: key, limit: 100 });
  return (
    <>
      <AdminHeader
        title={flag.label} description={flag.description}
        actions={flag.changed ? <ReasonButton url={`/api/admin/flags/${key}`} method="DELETE" title="Back to the default?" description={`Everyone gets what the code says: ${flag.fallback ? "on" : "off"}. Mailboxes chosen one by one are forgotten.`} confirm="Use the default" done="The default is back">Use the default</ReasonButton> : undefined}
      />
      <Stack gap={6}>
        <Grid min={200}>
          <StatCard label="On for" value={`${count(flag.on)} of ${count(flag.mailboxes)}`} hint="mailboxes" />
          <StatCard label="Default" value={flag.fallback ? "On" : "Off"} hint="also when the database cannot be read" />
        </Grid>
        <FlagForm key={String(flag.updatedAt?.getTime() ?? 0)} flagKey={key} enabled={flag.enabled} rollout={flag.rollout} targets={flag.targets} />
        <Section title="History">
          {history.length === 0 ? <p className="ui-muted">Nobody has changed it.</p> : (
            <Timeline>{history.map((entry) => <TimelineItem key={entry.id} title={change(entry)} time={<DateTime value={entry.at} />}>{entry.operator_email}: {entry.reason}</TimelineItem>)}</Timeline>
          )}
        </Section>
      </Stack>
    </>
  );
}
