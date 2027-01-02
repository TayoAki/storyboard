import { CLEANUP_STARTING_POINTS, describeCleanupAction } from "@app/core";
import { activeCleanupRun, getDb, latestCleanupScan, listCleanupPresets, listCleanupRuns, OLD_MAIL_FILL_DEFAULT } from "@app/db";
import { HelpLink } from "@/components/help/HelpLink";
import { AutoRefresh } from "@/components/Buttons";
import { CleanupNav } from "@/components/cleanup/CleanupNav";
import { RunHistory } from "@/components/cleanup/RunHistory";
import { RunProgress } from "@/components/cleanup/RunProgress";
import { SandboxFill } from "@/components/cleanup/SandboxFill";
import { toWire } from "@/components/cleanup/types";
import { conversations, isRunActive, LIMITS } from "@/components/cleanup/words";
import { Alert, Badge, Card, EmptyState, Grid, LinkButton, PageHeader, Row, Section, Stack } from "@/components/ui";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";
export const metadata = { title: "Clean up by condition · Inbox app" };

/** Cleaning up by what the mail is, whoever sent it: what is going on now, suggestions, saved cleanups and the latest runs. */
export default async function CleanupConditionsPage() {
  const account = await currentAccount();
  if (!account) return null;
  const db = getDb();
  const [presets, runs, busy, latest] = await Promise.all([
    listCleanupPresets(db, account.id), listCleanupRuns(db, account.id, { limit: 3 }), activeCleanupRun(db, account.id), latestCleanupScan(db, account.id),
  ]);
  const held = presets.filter((item) => item.pausedAt);
  const scanning = latest?.status === "queued" || latest?.status === "scanning";

  return (
    <>
      {(scanning || runs.some((run) => isRunActive(run.status))) && <AutoRefresh seconds={4} />}
      <PageHeader
        title="Clean up by condition"
        description="Get old mail out of the way in bulk. You always see a preview first, nothing is ever deleted, and one click puts everything back."
        actions={<><HelpLink article="clean-up-old-mail" /><LinkButton href="/cleanup/new" variant="primary" icon="plus">New cleanup</LinkButton></>}
      />
      <CleanupNav current="/cleanup/conditions" />
      <Stack gap={6}>
        {held.map((item) => (
          <Alert key={item.id} tone="warn" title={`The scheduled cleanup “${item.name}” is on hold`} actions={<LinkButton size="sm" href={`/cleanup/saved/${item.id}`}>Look at it</LinkButton>}>
            {item.pausedReason}
          </Alert>
        ))}
        {busy && (
          <Section title="In progress" actions={<LinkButton size="sm" href={`/cleanup/${busy.id}`} iconEnd="arrow-right">Details</LinkButton>}>
            <RunProgress initialRun={toWire(busy)} initialProblems={[]} />
          </Section>
        )}
        {latest && (latest.runnable || scanning) && (
          <Alert
            tone="info"
            title={scanning ? "A preview is being made" : `Your last preview found ${conversations(latest.matched)}`}
            actions={<LinkButton size="sm" href={`/cleanup/new?scan=${latest.id}`}>Open the preview</LinkButton>}
          >
            {scanning ? "It carries on while you are elsewhere." : "It has not been run yet. A preview can be used for a day."}
          </Alert>
        )}

        <Section title="Start from a suggestion" description="Each opens as a draft you can adjust. Nothing happens until you have seen a preview.">
          <Grid min={240} gap={4}>
            {CLEANUP_STARTING_POINTS.map((item) => (
              <Card key={item.id} fill title={item.name} footer={<LinkButton size="sm" href={`/cleanup/new?start=${item.id}`} iconEnd="arrow-right" aria-label={`Use the suggestion: ${item.name}`}>Use this</LinkButton>}>
                <p style={{ margin: 0 }}>{item.description}</p>
              </Card>
            ))}
          </Grid>
        </Section>

        <Section title="Saved cleanups" description="Your own. Each can also run by itself, weekly or monthly." actions={presets.length > 0 && <LinkButton size="sm" href="/cleanup/saved">All saved</LinkButton>}>
          <Card>
            {presets.length === 0 ? (
              <EmptyState compact icon="star" title="No saved cleanups yet" description="Build one and press “Save this cleanup”." />
            ) : (
              <Stack gap={3}>
                {presets.slice(0, 6).map((item) => (
                  <Row key={item.id} justify="between" gap={3}>
                    <div style={{ minWidth: 0, overflowWrap: "anywhere" }}>
                      <strong>{item.name}</strong> <span className="ui-muted">{describeCleanupAction(item.action)}</span>{" "}
                      {item.pausedAt ? <Badge tone="warn">On hold</Badge> : item.schedule !== "off" && <Badge tone="info" icon="clock">{item.schedule === "weekly" ? "Weekly" : "Monthly"}</Badge>}
                    </div>
                    <Row gap={2}>
                      <LinkButton size="sm" href={`/cleanup/new?preset=${item.id}`} icon="eye">Preview</LinkButton>
                      <LinkButton size="sm" href={`/cleanup/saved/${item.id}`} icon="edit">Edit</LinkButton>
                    </Row>
                  </Row>
                ))}
              </Stack>
            )}
          </Card>
        </Section>

        <Section title="Latest runs" actions={runs.length > 0 && <LinkButton size="sm" href="/cleanup/history">Full history</LinkButton>}>
          <RunHistory runs={runs.map(toWire)} />
        </Section>

        <Section title="Good to know">
          <Card>
            <ul style={{ margin: 0, paddingLeft: "var(--s-5)", display: "grid", gap: "var(--s-2)" }}>
              <li>A cleanup can archive, add a label, or mark as read. It cannot delete anything, move it to the trash or mark it as spam.</li>
              <li>{LIMITS.scan}</li>
              <li>{LIMITS.run}</li>
              <li>Undo restores each conversation the run changed: back in the inbox, the label removed, unread again. Mail that was already archived or read is left as it was. A label that a run created may stay in your label list, empty.</li>
            </ul>
          </Card>
        </Section>

        {account.provider === "sandbox" && (
          <Section title="Sandbox" description="Only shown for a sandbox mailbox.">
            <Card>
              <SandboxFill count={OLD_MAIL_FILL_DEFAULT} />
            </Card>
          </Section>
        )}
      </Stack>
    </>
  );
}
