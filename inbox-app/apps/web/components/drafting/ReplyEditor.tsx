"use client";

import { DEFAULT_BUDGET, REPLY_LIMITS, REPLY_PLACEHOLDERS, renderSavedReply, unknownPlaceholders } from "@app/core";
import { useRef, useState } from "react";
import { Button, CodeBlock, Drawer, Field, FormActions, Input, Row, Stack, TagInput, Textarea, useApi, useToast } from "@/components/ui";

export type ReplyItem = {
  id: string; title: string; body: string; tags: string[]; useWhen: string | null; archived: boolean;
  draftUses: number; manualUses: number; lastUsedAt: string | Date | null;
};
type Draft = { title: string; body: string; tags: string[]; useWhen: string };

export type Me = { name: string | null; company: string | null };

/** A new saved reply, in a panel over the list. */
export function NewReplyDrawer({ me, onClose }: { me: Me; onClose: () => void }) {
  return (
    <Drawer open onClose={onClose} title="New saved reply" description="Text you reuse. The app offers it to drafts when an email is about the same thing.">
      <ReplyForm reply={null} me={me} onSaved={onClose} onCancel={onClose} />
    </Drawer>
  );
}

/** Create or edit one saved reply, with a preview of how its placeholders fill in. */
export function ReplyForm({ reply, me, onSaved, onCancel }: { reply: ReplyItem | null; me: Me; onSaved?: () => void; onCancel?: () => void }) {
  const api = useApi();
  const toast = useToast();
  const [draft, setDraft] = useState<Draft>({ title: reply?.title ?? "", body: reply?.body ?? "", tags: reply?.tags ?? [], useWhen: reply?.useWhen ?? "" });
  const [sample, setSample] = useState("Dana Reyes");
  const [problem, setProblem] = useState<{ field: string | null; message: string } | null>(null);
  const body = useRef<HTMLTextAreaElement>(null);
  const unknown = unknownPlaceholders(draft.body);

  function insert(key: string) {
    const element = body.current;
    const token = `{{${key}}}`;
    const at = element ? element.selectionStart : draft.body.length;
    const end = element ? element.selectionEnd : draft.body.length;
    setDraft((current) => ({ ...current, body: current.body.slice(0, at) + token + current.body.slice(end) }));
    requestAnimationFrame(() => {
      element?.focus();
      element?.setSelectionRange(at + token.length, at + token.length);
    });
  }

  async function save() {
    setProblem(null);
    const payload = { title: draft.title, body: draft.body, tags: draft.tags, useWhen: draft.useWhen || null };
    const result = reply
      ? await api.run(`/api/drafting/snippets/${reply.id}`, { method: "PUT", body: payload })
      : await api.run("/api/drafting/snippets", { body: payload });
    if (!result.ok) {
      const field = /title/i.test(result.error) ? "title" : /placeholder|reply/i.test(result.error) ? "body" : /tag/i.test(result.error) ? "tags" : /use when/i.test(result.error) ? "useWhen" : null;
      return setProblem({ field, message: result.error });
    }
    toast.success(reply ? "Saved reply updated" : "Saved reply added", draft.title);
    onSaved?.();
  }
  const error = (field: string) => (problem?.field === field ? problem.message : undefined);

  return (
    <form onSubmit={(event) => { event.preventDefault(); void save(); }}>
      <Stack gap={4}>
        <Field label="Title" required error={error("title")} hint="What the reply is about, in the words people use: “Opening hours”, “Refund policy”.">
          <Input data-autofocus={reply ? undefined : true} value={draft.title} maxLength={REPLY_LIMITS.title} onChange={(event) => setDraft({ ...draft, title: event.target.value })} />
        </Field>
        <Field label="Reply" required error={error("body") ?? (unknown.length ? `Unknown placeholder: {{${unknown[0]}}}` : undefined)} hint={`Only the first ${DEFAULT_BUDGET.perReplyChars} characters are given to a draft, so put what matters first.`}>
          <Textarea ref={body} rows={8} value={draft.body} maxLength={REPLY_LIMITS.body} onChange={(event) => setDraft({ ...draft, body: event.target.value })} />
        </Field>
        <Row gap={2} role="group" aria-label="Insert a placeholder">
          <span className="ui-muted">Insert:</span>
          {REPLY_PLACEHOLDERS.map((entry) => (
            <Button key={entry.key} size="sm" title={entry.meaning} onClick={() => insert(entry.key)}>{`{{${entry.key}}}`}</Button>
          ))}
        </Row>
        <Field label="Use when…" optional error={error("useWhen")} hint="One line that says when this reply fits: “someone asks if we are open at the weekend”.">
          <Input value={draft.useWhen} maxLength={REPLY_LIMITS.useWhen} onChange={(event) => setDraft({ ...draft, useWhen: event.target.value })} />
        </Field>
        <Field label="Tags" optional error={error("tags")} hint="Words an email about this would contain, in every language you get mail in: hours, horario, öffnungszeiten.">
          <TagInput value={draft.tags} onChange={(tags) => setDraft({ ...draft, tags })} max={REPLY_LIMITS.tags} validate={(entry) => (entry.length > REPLY_LIMITS.tag ? "That tag is too long." : null)} />
        </Field>

        <Field label="Preview for a person named" hint="Names come from other people's emails, so only a plain name is ever filled in. Try a link or a sentence: the reply then greets “there”.">
          <Input value={sample} maxLength={120} onChange={(event) => setSample(event.target.value)} />
        </Field>
        <CodeBlock aria-label="Preview">{renderSavedReply(draft.body, { name: sample, myName: me.name, myCompany: me.company }) || "Nothing to preview yet."}</CodeBlock>

        <FormActions error={problem && !problem.field ? problem.message : undefined}>
          <Button type="submit" variant="primary" loading={api.busy} disabled={!draft.title.trim() || !draft.body.trim() || unknown.length > 0}>{reply ? "Save changes" : "Add reply"}</Button>
          {onCancel && <Button onClick={onCancel}>Cancel</Button>}
        </FormActions>
      </Stack>
    </form>
  );
}
