import { formatDay } from "@app/core";
import { composeDigest, getDb, getDigestSettings, listDigests, upcomingDigest } from "@app/db";
import { AutoRefresh } from "@/components/Buttons";
import { Alert, Badge, Card, CodeBlock, Collapsible, DateTime, EmptyState, Grid, Grow, PageHeader, Row, Section, Stack } from "@/components/ui";
import { DigestSettingsForm, SendNowButton } from "@/components/insights/DigestSettingsForm";
import { DigestSections, DigestStatus } from "@/components/insights/DigestView";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";

export default async function DigestPage() {
  const account = await currentAccount();
  if (!account) return null;
  const db = getDb();
  const settings = await getDigestSettings(db, account.id);
  const [saved] = await db.query("select 1 from digest_settings where mail_account_id = $1", [account.id]);
  const [next, history, preview] = await Promise.all([upcomingDigest(db, account.id), listDigests(db, account.id, 30), composeDigest(db, account.id, settings)]);
  const pending = history.some((digest) => digest.status === "queued" || digest.status === "sending");
  const { digest, period } = preview;

  return (
    <>
      {pending && <AutoRefresh />}
      <PageHeader title="Daily digest" description="One email a day that sums up what was handled, what is waiting for you and what went wrong. Built from your activity, with no AI." />
      <Stack gap={6}>
        <Grid min={320} gap={5}>
          <Card title="Settings">
            <DigestSettingsForm settings={settings} saved={Boolean(saved)} />
          </Card>
          <Stack gap={4}>
            <Card title="Delivery">
              <Stack gap={3}>
                <div>
                  <div className="ui-muted">Sent to</div>
                  <strong style={{ overflowWrap: "anywhere" }}>{account.email}</strong>
                  <div className="ui-muted">Always your own address. It cannot be changed here or anywhere else.</div>
                </div>
                <div>
                  <div className="ui-muted">Next digest</div>
                  {next ? (
                    <strong>
                      <DateTime value={next.runAt} />
                    </strong>
                  ) : (
                    <strong>{settings.enabled ? "Not scheduled" : "Off"}</strong>
                  )}
                  {next && <div className="ui-muted">For {formatDay(next.day)}, at {settings.sendTime} {settings.timezone} time. At most one a day.</div>}
                </div>
                {settings.enabled && !next && (
                  <Alert tone="warn" title="No digest is scheduled">
                    Save the settings again to schedule the next one.
                  </Alert>
                )}
                <Row>
                  <SendNowButton recipient={account.email} pending={pending} />
                </Row>
                <div className="ui-muted">“Send one now” sends a test covering the last 24 hours. It does not replace today’s digest. The worker must be running to deliver it.</div>
              </Stack>
            </Card>
          </Stack>
        </Grid>

        <Section title="Preview" description="What the next digest would contain if it were sent right now, with the sections you have saved.">
          <Card>
            <Stack gap={4}>
              <div>
                <div className="ui-muted">Subject</div>
                <strong style={{ overflowWrap: "anywhere" }}>{digest.subject}</strong>
                <div className="ui-muted">
                  Covers <DateTime value={period.start} /> to <DateTime value={period.end} />. {digest.totals.processed} email{digest.totals.processed === 1 ? "" : "s"} looked at
                  {digest.totals.noMatch > 0 ? `, ${digest.totals.noMatch} matched no rule` : ""}.
                </div>
              </div>
              {digest.empty && (
                <Alert tone="info" title="Nothing to report so far">
                  {settings.sendWhenEmpty ? "The digest would still be sent, because you asked for it even when empty." : "If it stays this way, no email is sent and the day is noted as skipped."}
                </Alert>
              )}
              <DigestSections sections={digest.sections} />
              <Collapsible title="Show the email as plain text">
                <CodeBlock>{digest.text}</CodeBlock>
              </Collapsible>
            </Stack>
          </Card>
        </Section>

        <Section title="History" description="Every digest built, newest first: daily ones and tests.">
          {history.length === 0 ? (
            <Card>
              <EmptyState compact icon="mail" title="No digests yet" description="Turn the digest on, or send one now to see what it looks like." />
            </Card>
          ) : (
            <Stack gap={3}>
              {history.map((item) => (
                <Card key={item.id}>
                  <Row align="start" gap={3}>
                    <Grow style={{ flexBasis: 260 }}>
                      <strong>{item.subject ?? `Digest for ${formatDay(item.day)}`}</strong>
                      <div className="ui-muted">
                        {item.kind === "test" ? "Test" : `Daily, for ${formatDay(item.day)}`} · to {item.recipient} · <DateTime value={item.sent_at ?? item.created_at} />
                      </div>
                      {item.note && <div className="ui-muted">{item.note}</div>}
                    </Grow>
                    <Row gap={2}>
                      {item.kind === "test" && <Badge>Test</Badge>}
                      <DigestStatus status={item.status} />
                    </Row>
                  </Row>
                  {item.content && (
                    <div style={{ marginTop: "var(--s-3)" }}>
                      <Collapsible title="Show what it said">
                        <Stack gap={4}>
                          <DigestSections sections={item.content.sections} />
                          {item.body && <CodeBlock>{item.body}</CodeBlock>}
                        </Stack>
                      </Collapsible>
                    </div>
                  )}
                </Card>
              ))}
            </Stack>
          )}
        </Section>
      </Stack>
    </>
  );
}
