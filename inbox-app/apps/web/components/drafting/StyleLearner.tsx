"use client";

import { STYLE_READING } from "@app/core";
import { useState } from "react";
import { usePolling } from "@/components/assistant/usePolling";
import { Alert, Button, Card, Checkbox, Field, FormActions, Row, Spinner, Stack, Textarea, useApi, useConfirm, useToast } from "@/components/ui";

export type StyleRunView = { id: string; status: "working" | "ready" | "failed" | "accepted" | "discarded"; description: string | null; emailsRead: number; charsSent: number; error: string | null };

const n = (value: number) => value.toLocaleString("en-US");

/** Opt-in: read recent sent mail once, show the description, and use it only after the user approves it. */
export function StyleLearner({ mailbox, current, openRun }: { mailbox: string; current: string | null; openRun: StyleRunView | null }) {
  const api = useApi();
  const toast = useToast();
  const confirm = useConfirm();
  const [run, setRun] = useState<StyleRunView | null>(openRun);
  const [consent, setConsent] = useState(false);
  const [text, setText] = useState(openRun?.status === "ready" ? openRun.description ?? "" : "");
  const [learned, setLearned] = useState(current);
  const [editing, setEditing] = useState<string | null>(null);

  const { slow } = usePolling<{ run: StyleRunView }>(run?.status === "working" ? `/api/drafting/style/${run.id}` : null, (data) => {
    if (data.run.status === "working") return false;
    setRun(data.run);
    if (data.run.status === "ready") setText(data.run.description ?? "");
    return true;
  });

  async function start() {
    const result = await api.run<{ id: string }>("/api/drafting/style", { body: { consent: true }, refresh: false });
    if (!result.ok) return toast.error("Could not start", result.error);
    setConsent(false);
    setRun({ id: result.data.id, status: "working", description: null, emailsRead: 0, charsSent: 0, error: null });
  }

  async function decide(outcome: "accepted" | "discarded") {
    if (!run) return;
    const result = await api.run(`/api/drafting/style/${run.id}`, { method: "PATCH", body: outcome === "accepted" ? { outcome, description: text } : { outcome } });
    if (!result.ok) return toast.error(outcome === "accepted" ? "Could not save the description" : "Could not discard it", result.error);
    if (outcome === "accepted") {
      setLearned(text.trim());
      toast.success("Style saved", "New drafts will follow it.");
    } else toast.success("Description discarded", "Nothing was kept.");
    setRun(null);
    setText("");
  }

  async function saveLearned(value: string | null) {
    if (value === null && !(await confirm({ title: "Remove the learned style?", message: "Drafts go back to your profile's choices alone. You can learn it again at any time.", confirmLabel: "Remove", danger: true }))) return;
    const result = await api.run("/api/drafting/profile", { method: "PUT", body: { learnedStyle: value } });
    if (!result.ok) return toast.error("Could not save", result.error);
    setLearned(value?.trim() || null);
    setEditing(null);
    toast.success(value ? "Style description updated" : "Learned style removed");
  }

  return (
    <Stack gap={5}>
      <Card title="How you write, in use now" description="This description is given to every draft together with your writing profile.">
        {editing !== null ? (
          <Stack gap={3}>
            <Field label="Style description"><Textarea rows={6} value={editing} maxLength={STYLE_READING.descriptionChars} onChange={(event) => setEditing(event.target.value)} /></Field>
            <FormActions error={api.error}>
              <Button variant="primary" loading={api.busy} disabled={!editing.trim()} onClick={() => saveLearned(editing)}>Save</Button>
              <Button onClick={() => setEditing(null)}>Cancel</Button>
            </FormActions>
          </Stack>
        ) : learned ? (
          <Stack gap={3}>
            <p style={{ margin: 0, whiteSpace: "pre-wrap", overflowWrap: "anywhere" }} data-learned-style>{learned}</p>
            <Row gap={2}>
              <Button size="sm" icon="edit" onClick={() => setEditing(learned)}>Edit</Button>
              <Button size="sm" icon="trash" variant="danger" disabled={api.busy} onClick={() => saveLearned(null)}>Remove</Button>
            </Row>
          </Stack>
        ) : (
          <p className="ui-muted" style={{ margin: 0 }}>Nothing learned yet. Drafts follow your writing profile only.</p>
        )}
      </Card>

      {run?.status === "ready" ? (
        <Card title="Review what was learned" description={`Written from ${run.emailsRead} of your sent emails (${n(run.charsSent)} characters were sent to the AI). It is not used until you press “Use this”.`} tone="good">
          <Stack gap={3}>
            <Field label="How you write" hint="Edit anything that is wrong or that you would rather not have copied.">
              <Textarea rows={7} value={text} maxLength={STYLE_READING.descriptionChars} onChange={(event) => setText(event.target.value)} />
            </Field>
            <FormActions error={api.error}>
              <Button variant="primary" icon="check" loading={api.busy} disabled={!text.trim()} onClick={() => decide("accepted")}>Use this</Button>
              <Button icon="trash" disabled={api.busy} onClick={() => decide("discarded")}>Discard</Button>
            </FormActions>
          </Stack>
        </Card>
      ) : run?.status === "working" ? (
        <Card aria-busy="true">
          <Stack gap={2}>
            <Spinner label="Reading your recent sent mail" />
            <span className="ui-muted">{slow ? "Still working. This needs the worker to be running." : "This usually takes a few seconds. You can leave this screen and come back."}</span>
          </Stack>
        </Card>
      ) : (
        <Card title={learned ? "Learn it again" : "Learn from your sent mail"} description="Optional. Nothing is read until you start it here.">
          <Stack gap={3}>
            {run?.status === "failed" && <Alert tone="warn" title="The last attempt did not finish">{run.error ?? "Something went wrong."}</Alert>}
            <div>
              <strong>Exactly what happens when you start</strong>
              <ol style={{ margin: "var(--s-2) 0 0", paddingLeft: "var(--s-5)" }}>
                <li>The app opens the {STYLE_READING.threads} most recent conversations in the Sent folder of <strong>{mailbox}</strong>. It only reads: it cannot change, move or send anything.</li>
                <li>From up to {STYLE_READING.emails} emails that you wrote, it takes the first {n(STYLE_READING.charsPerEmail)} characters of your own text. Quoted and forwarded text is left out, and addresses, links and long numbers are replaced with a marker. Subjects and recipients are not used.</li>
                <li>Those excerpts, at most {n(STYLE_READING.totalChars)} characters in all, are sent once to the AI model set for drafts in Settings. It writes a few sentences about how you write: length, greeting, sign-off, tone and phrases you reuse.</li>
                <li>The excerpts are not saved anywhere by the app. Only the description is kept, and it is not used in any draft until you have read it, changed what you like, and pressed “Use this”. You can discard it instead.</li>
              </ol>
            </div>
            <Checkbox label="I have read this, and the app may read my recent sent mail once" checked={consent} onChange={(event) => setConsent(event.target.checked)} />
            <FormActions>
              <Button variant="primary" icon="mail" loading={api.busy} disabled={!consent} onClick={start}>Read my sent mail</Button>
            </FormActions>
          </Stack>
        </Card>
      )}
    </Stack>
  );
}
