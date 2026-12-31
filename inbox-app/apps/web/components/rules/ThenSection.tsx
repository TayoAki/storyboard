"use client";

import { Alert, Badge, Card, Checkbox, Field, Input, Row, Stack, TagInput, Textarea } from "@/components/ui";
import type { SectionProps } from "./WhenSection";

const Sends = () => <Badge tone="warn">Sends email · cannot be undone</Badge>;

/** What the rule does. One control per action; each sending action says so. */
export function ThenSection({ draft, set, error }: SectionProps) {
  const lead = draft.kind === "lead_source";
  return (
    <Card
      title={lead ? "3. Also do" : "2. Then"}
      description={lead ? "Optional extras for the notification email itself, on top of emailing the lead." : "What should happen to a matching email? Pick one or more."}
    >
      <Stack gap={4}>
        {error("actions") && <Alert tone="bad">{error("actions")}</Alert>}
        <Field label="Add labels" optional hint="Press Enter after each label." error={error("action.label")}>
          <TagInput value={draft.labels} onChange={(labels) => set({ labels }, "actions", "action.label")} placeholder={lead ? "Lead" : "Receipts"} max={5} />
        </Field>
        <Stack gap={2} role="group" aria-label="Tidy up">
          <Checkbox label="Mark it read" checked={draft.markRead} onChange={(event) => set({ markRead: event.target.checked }, "actions")} />
          <Checkbox label="Star it" checked={draft.star} onChange={(event) => set({ star: event.target.checked }, "actions")} />
          <Checkbox label="Archive it" hint="Moves it out of the inbox. It is not deleted." checked={draft.archive} onChange={(event) => set({ archive: event.target.checked }, "actions")} />
        </Stack>

        <Stack gap={2}>
          <Checkbox
            label="Draft a reply"
            hint="The AI writes a reply and saves it in your drafts. You decide whether to send it."
            checked={draft.draftReply}
            onChange={(event) => set({ draftReply: event.target.checked }, "actions")}
          />
          {draft.draftReply && (
            <Field label="Guidance for the draft" optional hint="Tone, what to say, what to avoid." error={error("action.draft_reply")}>
              <Textarea rows={2} value={draft.draftGuidance} onChange={(event) => set({ draftGuidance: event.target.value }, "action.draft_reply")} placeholder="Friendly and short. Offer a call next week." />
            </Field>
          )}
        </Stack>

        <Stack gap={2}>
          <Row gap={3}>
            <Checkbox label="Send a fixed reply" hint="The same text every time, to whoever sent the email." checked={draft.reply} onChange={(event) => set({ reply: event.target.checked }, "actions")} />
            {draft.reply && <Sends />}
          </Row>
          {draft.reply && (
            <Field label="Reply text" required error={error("action.reply")}>
              <Textarea rows={4} value={draft.replyBody} onChange={(event) => set({ replyBody: event.target.value }, "action.reply")} placeholder="Thanks for your email. We reply within one working day." />
            </Field>
          )}
        </Stack>

        <Stack gap={2}>
          <Row gap={3}>
            <Checkbox label="Forward it" hint="To one address that you type here." checked={draft.forward} onChange={(event) => set({ forward: event.target.checked }, "actions")} />
            {draft.forward && <Sends />}
          </Row>
          {draft.forward && (
            <Field label="Forward to" required hint="Only this address ever receives the forward. The AI cannot change it." error={error("action.forward")}>
              <Input type="email" inputMode="email" autoComplete="off" value={draft.forwardTo} onChange={(event) => set({ forwardTo: event.target.value }, "action.forward")} placeholder="books@yourcompany.com" />
            </Field>
          )}
        </Stack>
      </Stack>
    </Card>
  );
}
