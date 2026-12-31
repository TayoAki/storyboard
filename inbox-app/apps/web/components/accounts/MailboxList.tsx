"use client";

import { useState } from "react";
import { Alert, Badge, Button, Card, Dialog, Field, FormActions, Grow, InlineEdit, Input, Row, Stack, useApi, useToast } from "@/components/ui";
import { useSensitive } from "@/components/security/useSensitive";
import { providerName } from "./AccountSwitcher";

export type MailboxRow = {
  id: string; email: string; provider: string; status: string; label: string | null; isDefault: boolean;
  /** How new mail reaches the app for a connected mailbox, or what went wrong setting that up. */
  delivery: { type: string | null; note: string | null } | null;
  /** The plan somebody pays for, which ends when the mailbox is removed. */
  paidPlan?: string | null;
};

const STATUS: Record<string, { text: string; tone: "good" | "warn" | "bad"; icon: "check" | "alert" }> = {
  active: { text: "Connected", tone: "good", icon: "check" },
  needs_trigger: { text: "Connected, but new mail is not arriving", tone: "warn", icon: "alert" },
  disconnected: { text: "Disconnected", tone: "bad", icon: "alert" },
};

function statusOf(mailbox: MailboxRow) {
  if (mailbox.provider === "sandbox") return { text: "Ready", tone: "good" as const, icon: "check" as const };
  return STATUS[mailbox.status] ?? { text: mailbox.status, tone: "warn" as const, icon: "alert" as const };
}

function describe(mailbox: MailboxRow, composioReady: boolean): string {
  if (mailbox.provider === "sandbox") return "A practice mailbox stored inside this app. Nothing it sends leaves the app.";
  if (mailbox.provider !== "composio") return `Connected through ${mailbox.provider}.`;
  if (!composioReady) return "Gmail through Composio. This server has no Composio API key, so the mailbox cannot be read or changed right now.";
  if (mailbox.status === "needs_trigger") return `Gmail through Composio. The new-mail trigger could not be created${mailbox.delivery?.note ? `: ${mailbox.delivery.note}` : "."} Until then the app does not act on this mailbox. Connect it again to retry.`;
  const how = mailbox.delivery?.type === "webhook" ? "New mail is pushed to the app within seconds." : mailbox.delivery?.type === "poll" ? "New mail is fetched every few minutes." : "";
  return `Gmail through Composio. ${how}`.trim();
}

/** The person's mailboxes: switch, rename, make default, check the connection, remove. */
export function MailboxList({ mailboxes, currentId, composioReady }: { mailboxes: MailboxRow[]; currentId: string | null; composioReady: boolean }) {
  const api = useApi();
  const toast = useToast();
  const [removing, setRemoving] = useState<MailboxRow | null>(null);

  async function act(url: string, options: { method?: "POST" | "PATCH"; body?: unknown }, done: string) {
    const result = await api.run<{ status?: string }>(url, options);
    if (result.ok) toast.success(done);
    else toast.error("That did not work", result.error);
    return result;
  }
  async function switchTo(mailbox: MailboxRow) {
    const result = await api.run("/api/accounts/select", { body: { id: mailbox.id }, refresh: false });
    if (result.ok) window.location.assign("/accounts");
    else toast.error("Could not switch mailbox", result.error);
  }

  return (
    <Stack gap={3}>
      {mailboxes.map((mailbox) => {
        const status = statusOf(mailbox);
        const current = mailbox.id === currentId;
        return (
          <Card key={mailbox.id}>
            <Row align="start" gap={3}>
              <Grow style={{ flexBasis: 280 }}>
                <Stack gap={2}>
                  <Row gap={2}>
                    <strong>
                      <InlineEdit
                        label={`Name for ${mailbox.email}`}
                        value={mailbox.label ?? mailbox.email}
                        maxLength={60}
                        onSave={async (text) => {
                          // Putting the address back (or clearing the box) removes the name.
                          const label = text.trim() === mailbox.email ? null : text.trim() || null;
                          return (await api.run(`/api/accounts/${mailbox.id}`, { method: "PATCH", body: { label } })).ok ? null : "The name could not be saved.";
                        }}
                      />
                    </strong>
                    {current && <Badge tone="accent">In use</Badge>}
                    {mailbox.isDefault && <Badge>Default</Badge>}
                  </Row>
                  {mailbox.label && <div>{mailbox.email}</div>}
                  <Row gap={2}>
                    <Badge>{providerName(mailbox.provider)}</Badge>
                    <Badge tone={status.tone} icon={status.icon}>{status.text}</Badge>
                  </Row>
                  <div className="ui-muted">{describe(mailbox, composioReady)}</div>
                </Stack>
              </Grow>
              <Row gap={2}>
                {!current && <Button size="sm" variant="primary" onClick={() => switchTo(mailbox)}>Switch to this</Button>}
                {!mailbox.isDefault && <Button size="sm" onClick={() => act(`/api/accounts/${mailbox.id}`, { method: "PATCH", body: { isDefault: true } }, "Default mailbox changed")}>Make default</Button>}
                {mailbox.provider === "composio" && composioReady && (
                  <Button size="sm" icon="refresh" onClick={() => act(`/api/accounts/${mailbox.id}/check`, {}, "Connection checked")}>Check connection</Button>
                )}
                <Button size="sm" variant="danger" icon="trash" onClick={() => setRemoving(mailbox)}>Remove</Button>
              </Row>
            </Row>
          </Card>
        );
      })}
      <RemoveDialog mailbox={removing} onClose={() => setRemoving(null)} wasCurrent={removing?.id === currentId} />
    </Stack>
  );
}

function RemoveDialog({ mailbox, onClose, wasCurrent }: { mailbox: MailboxRow | null; onClose: () => void; wasCurrent: boolean }) {
  const sensitive = useSensitive();
  const [problem, setProblem] = useState<string | null>(null);
  const toast = useToast();
  const [typed, setTyped] = useState("");
  const close = () => {
    setTyped("");
    setProblem(null);
    onClose();
  };
  async function remove() {
    if (!mailbox) return;
    const result = await sensitive.run<{ providerNote: string | null }>(`/api/accounts/${mailbox.id}`, { method: "DELETE", body: { confirm: typed }, refresh: !wasCurrent });
    if (!result.ok) return void (result.cancelled || setProblem(result.error));
    toast.success("Mailbox removed", result.data.providerNote ?? undefined);
    close();
    // The app is now looking at another mailbox (or none): load afresh.
    if (wasCurrent) window.location.assign("/accounts");
  }
  const matches = !!mailbox && typed.trim().toLowerCase() === mailbox.email.toLowerCase();
  return (
    <>
    <Dialog open={!!mailbox} onClose={close} title={`Remove ${mailbox?.email ?? "mailbox"}?`} size="sm">
      <form onSubmit={(event) => { event.preventDefault(); void remove(); }}>
        <Stack gap={4}>
          <Alert tone="bad" title="This cannot be undone">
            Its rules, activity, settings and everything else stored for it here are deleted.
            {mailbox?.provider === "sandbox" ? " The test mailbox and its emails are deleted too." : " Your real mailbox keeps all its email; this app's access to it is removed."}
          </Alert>
          {mailbox?.paidPlan && <Alert tone="warn" title={`${mailbox.paidPlan} ends at once`}>Nobody is charged for it again. The app does not pay back time that is paid but not used.</Alert>}
          <Field label={`Type ${mailbox?.email ?? ""} to confirm`}>
            <Input value={typed} onChange={(event) => setTyped(event.target.value)} autoComplete="off" data-autofocus />
          </Field>
          <FormActions error={problem}>
            <Button onClick={close}>Cancel</Button>
            <Button type="submit" variant="danger" loading={sensitive.busy} disabled={!matches}>Remove mailbox</Button>
          </FormActions>
        </Stack>
      </form>
    </Dialog>
    {sensitive.dialog /* outside the form above, or its own form would submit that one too */}
    </>
  );
}
