import { getDb, getStatusLabelSettings, statusLabelSummary } from "@app/db";
import { HelpLink } from "@/components/help/HelpLink";
import { AutoRefresh } from "@/components/Buttons";
import { LabelsForm } from "@/components/replies/LabelsForm";
import { Alert, Badge, Card, LinkButton, PageHeader, ProgressBar, Row, Stack } from "@/components/ui";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";

export default async function StatusLabelsPage() {
  const account = await currentAccount();
  if (!account) return null;
  const db = getDb();
  const [settings, summary] = await Promise.all([getStatusLabelSettings(db, account.id), statusLabelSummary(db, account.id)]);
  return (
    <>
      <AutoRefresh seconds={4} />
      <PageHeader eyebrow="Replies" title="Status labels in your mailbox" description="See in your own mail app who owes whom an answer. Each tracked conversation carries one label, which changes as the conversation does." actions={<><HelpLink article="status-labels" /><LinkButton href="/replies">Back to replies</LinkButton></>} />
      <Stack gap={5}>
        <Card title={settings.enabled ? "On" : "Off"}>
          <Stack gap={3}>
            {summary.byLabel.length > 0 ? (
              <Row gap={2}>{summary.byLabel.map((entry) => <Badge key={entry.label} icon="tag">{entry.label}: {entry.count}</Badge>)}</Row>
            ) : (
              <span className="ui-muted">{settings.enabled ? "No conversation is labelled yet." : "No status labels are in your mailbox."}</span>
            )}
            {summary.working && <ProgressBar label={settings.enabled ? "Bringing labels up to date" : "Removing labels"} />}
          </Stack>
        </Card>
        <LabelsForm key={settings.enabled ? "on" : "off"} enabled={settings.enabled} names={settings.names} total={summary.total} left={!settings.enabled && !summary.working ? summary.total : 0} />
        <Alert tone="info" title="Your own labels are safe">
          The app keeps a list of the labels it added and only ever removes those. If you put one of these labels on a conversation yourself, it stays, and the app adds none of the same name. If you take one of the app’s labels off, it stays off until the status changes.
        </Alert>
      </Stack>
    </>
  );
}
