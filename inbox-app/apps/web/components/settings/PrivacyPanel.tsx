"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Alert, Button, Card, Dialog, Field, Input, Row, SimpleTable, Stack, useToast } from "@/components/ui";
import { number } from "./shared";

const PHRASE = "delete my data";

/** Plain descriptions of the tables this app knows. A table added by another feature is still listed, by name. */
const TABLE_TEXT: Record<string, string> = {
  rules: "Your rules: names, conditions, actions and, for a lead rule, your email text",
  sender_patterns: "Senders a rule has learned to include or leave out",
  decisions: "One line per email handled: sender, subject, which rule, why. No email body",
  actions_log: "Each action taken on an email and how to undo it. A sent or drafted text is kept here",
  inbound_events: "The notice that a new email arrived (an id, not the email)",
  leads_contacted: "Addresses of leads already emailed, so nobody is emailed twice",
  jobs: "Work queued for the mail worker",
  sandbox_messages: "The practice mailbox’s emails, including their text",
  account_settings: "The settings on this screen",
  onboarding_progress: "How far you got in the guided setup",
};

export function PrivacyPanel({ counts, provider }: { counts: { table: string; rows: number }[]; provider: string }) {
  const router = useRouter();
  const toast = useToast();
  const [exporting, setExporting] = useState(false);
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState("");
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const total = counts.reduce((sum, entry) => sum + entry.rows, 0);

  async function exportData() {
    setExporting(true);
    try {
      const response = await fetch("/api/account/export", { cache: "no-store" });
      if (!response.ok) throw new Error((await response.json().catch(() => null))?.error ?? `Request failed (${response.status})`);
      const name = /filename="([^"]+)"/.exec(response.headers.get("content-disposition") ?? "")?.[1] ?? "inbox-app-export.json";
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement("a");
      link.href = url;
      link.download = name;
      document.body.append(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
      toast.success("Export downloaded", name);
    } catch (problem) {
      toast.error("The export failed", problem instanceof Error ? problem.message : undefined);
    }
    setExporting(false);
  }

  async function deleteData() {
    setDeleting(true);
    setError(null);
    try {
      const response = await fetch("/api/account/delete", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ confirm: typed }) });
      const data = await response.json().catch(() => null);
      if (!response.ok) throw new Error(data?.error ?? `Request failed (${response.status})`);
      toast.success("Your data was deleted", `${number(data.total)} stored items removed.`);
      setOpen(false);
      router.push("/onboarding");
      router.refresh();
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Something went wrong.");
    }
    setDeleting(false);
  }

  return (
    <Stack gap={5}>
      <Card title="What this app keeps">
        <Stack gap={4}>
          <div>
            <strong>Stored</strong>
            <ul style={{ margin: "var(--s-2) 0 0", paddingLeft: "var(--s-4)" }}>
              <li>For each email it handles: the sender, the subject, the email’s id, the time, which rule matched, the reason and the AI’s confidence.</li>
              <li>Each action it took and what is needed to undo it. For a reply, a draft or a lead email, that includes the text that was written.</li>
              <li>Your rules and settings, and the addresses of leads it has emailed for you.</li>
              {provider === "sandbox" && <li>The practice mailbox itself, with the full text of its emails, because that mailbox lives in this app.</li>}
            </ul>
          </div>
          <div>
            <strong>Not stored</strong>
            <ul style={{ margin: "var(--s-2) 0 0", paddingLeft: "var(--s-4)" }}>
              <li>The body of emails in a connected mailbox. It is fetched when needed and not saved.</li>
              <li>Attachments.</li>
              <li>Your mailbox password. This app never asks for it.</li>
            </ul>
          </div>
          <p className="ui-muted" style={{ margin: 0 }}>
            The subject line is stored as written so the Activity screen is readable. What is sent to an AI model is described under the AI model tab.
          </p>
        </Stack>
      </Card>

      <Card flush title="Stored for you right now" description={`${number(total)} items in ${counts.length} places. Counted from the database when this page loaded.`}>
        <SimpleTable
          caption="Stored items by kind"
          dense
          columns={[{ header: "What" }, { header: "Items", align: "right" }]}
          rows={counts.map((entry) => ({ key: entry.table, cells: [TABLE_TEXT[entry.table] ?? `Other data (${entry.table})`, number(entry.rows)] }))}
        />
      </Card>

      <Card title="Export my data" description="One JSON file with every item counted above, plus your account record. Saved access keys, if any, are left out.">
        <Row>
          <Button icon="download" loading={exporting} onClick={exportData}>
            Download my data
          </Button>
        </Row>
      </Card>

      <Card tone="bad" title="Delete my data">
        <Stack gap={3}>
          <p style={{ margin: 0 }}>
            Removes everything counted above: rules, activity and its undo history, the review queue, settings and{" "}
            {provider === "sandbox" ? "the practice mailbox’s emails" : "queued work"}. This cannot be undone. Your mailbox address stays connected, so the app starts again
            from the guided setup.
          </p>
          <ul className="ui-muted" style={{ margin: 0, paddingLeft: "var(--s-4)" }}>
            <li>Past actions can no longer be undone from this app, because the record of them is deleted.</li>
            <li>Emails that were already sent stay sent.</li>
            {provider !== "sandbox" && <li>Nothing in your real mailbox is deleted or changed.</li>}
          </ul>
          <Row>
            <Button
              variant="danger"
              icon="trash"
              onClick={() => {
                setTyped("");
                setError(null);
                setOpen(true);
              }}
            >
              Delete my data
            </Button>
          </Row>
        </Stack>
      </Card>

      <Dialog
        open={open}
        onClose={() => !deleting && setOpen(false)}
        size="sm"
        title="Delete all your data?"
        description={`${number(total)} stored items will be removed for good.`}
        footer={
          <>
            <Button data-autofocus onClick={() => setOpen(false)} disabled={deleting}>
              Cancel
            </Button>
            <Button variant="danger" loading={deleting} disabled={typed.trim().toLowerCase() !== PHRASE} onClick={deleteData}>
              Delete everything
            </Button>
          </>
        }
      >
        <Stack gap={3}>
          <p style={{ margin: 0 }}>Download an export first if you might want any of it later.</p>
          <Field label={`Type “${PHRASE}” to confirm`}>
            <Input value={typed} onChange={(event) => setTyped(event.target.value)} autoComplete="off" spellCheck={false} />
          </Field>
          {error && (
            <Alert tone="bad" title="Nothing was deleted">
              {error}
            </Alert>
          )}
        </Stack>
      </Dialog>
    </Stack>
  );
}
