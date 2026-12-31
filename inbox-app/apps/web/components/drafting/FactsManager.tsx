"use client";

import { FACT_LIMITS } from "@app/core";
import { useState } from "react";
import {
  Badge, Button, Card, Checkbox, Dialog, EmptyState, Field, FormActions, Grow, IconButton, Input, Row, Stack, Textarea, useApi, useConfirm, useToast,
} from "@/components/ui";

export type FactItem = { id: string; title: string; body: string; onlyIfAsked: boolean; draftUses: number };

const STARTERS = [
  { title: "Opening hours", body: "" },
  { title: "Prices", body: "" },
  { title: "Returns and refunds", body: "" },
  { title: "Delivery", body: "" },
];

function FactDialog({ fact, start, onClose }: { fact: FactItem | null; start?: { title: string; body: string }; onClose: () => void }) {
  const api = useApi();
  const toast = useToast();
  const [title, setTitle] = useState(fact?.title ?? start?.title ?? "");
  const [body, setBody] = useState(fact?.body ?? start?.body ?? "");
  const [onlyIfAsked, setOnlyIfAsked] = useState(fact?.onlyIfAsked ?? false);

  async function save() {
    const payload = { title, body, onlyIfAsked };
    const result = fact ? await api.run(`/api/drafting/facts/${fact.id}`, { method: "PUT", body: payload }) : await api.run("/api/drafting/facts", { body: payload });
    if (!result.ok) return;
    toast.success(fact ? "Fact updated" : "Fact added", title);
    onClose();
  }

  return (
    <Dialog open onClose={onClose} title={fact ? "Edit fact" : "New fact"} description="Something true about you or your business that a reply may state.">
      <form onSubmit={(event) => { event.preventDefault(); void save(); }}>
        <Stack gap={4}>
          <Field label="Title" required hint="The topic, in the words people ask with: “Opening hours”, “Prices”.">
            <Input data-autofocus value={title} maxLength={FACT_LIMITS.title} onChange={(event) => setTitle(event.target.value)} />
          </Field>
          <Field label="The fact" required hint="Short and exact. Drafts are told to state nothing about prices, times or policies beyond what is written here.">
            <Textarea rows={4} value={body} placeholder="Monday to Friday, 9:00 to 17:00. Closed at weekends." maxLength={FACT_LIMITS.body} onChange={(event) => setBody(event.target.value)} />
          </Field>
          <Checkbox
            label="Do not share unless asked" checked={onlyIfAsked} onChange={(event) => setOnlyIfAsked(event.target.checked)}
            hint="Given to a draft only when the email asks a question and mentions this topic by its title."
          />
          <FormActions error={api.error}>
            <Button type="submit" variant="primary" loading={api.busy} disabled={!title.trim() || !body.trim()}>{fact ? "Save changes" : "Add fact"}</Button>
            <Button onClick={onClose}>Cancel</Button>
          </FormActions>
        </Stack>
      </form>
    </Dialog>
  );
}

/** The list of facts drafts may state. */
export function FactsManager({ facts }: { facts: FactItem[] }) {
  const api = useApi();
  const toast = useToast();
  const confirm = useConfirm();
  const [editing, setEditing] = useState<{ fact: FactItem | null; start?: { title: string; body: string } } | null>(null);

  async function remove(fact: FactItem) {
    if (!(await confirm({ title: `Delete the fact “${fact.title}”?`, message: "Drafts will no longer be able to state it.", confirmLabel: "Delete", danger: true }))) return;
    const result = await api.run(`/api/drafting/facts/${fact.id}`, { method: "DELETE" });
    if (result.ok) toast.success("Fact deleted", fact.title);
    else toast.error("Could not delete the fact", result.error);
  }

  const missing = STARTERS.filter((starter) => !facts.some((fact) => fact.title.toLowerCase() === starter.title.toLowerCase()));

  return (
    <Stack gap={4}>
      <Row justify="between">
        <span className="ui-muted">{facts.length === 0 ? "" : `${facts.length} of ${FACT_LIMITS.perAccount}`}</span>
        <Button variant="primary" icon="plus" onClick={() => setEditing({ fact: null })}>New fact</Button>
      </Row>

      {facts.length === 0 ? (
        <EmptyState icon="info" title="No facts yet" description="Add the things people ask about: opening hours, prices, policies. A draft may only state what is written here, in a saved reply or in the rule's guidance." />
      ) : (
        <Stack gap={3} as="ul" style={{ listStyle: "none", margin: 0, padding: 0 }}>
          {facts.map((fact) => (
            <li key={fact.id}>
              <Card>
                <Row align="start" gap={3}>
                  <Grow style={{ flexBasis: 260 }}>
                    <Row gap={2}>
                      <strong>{fact.title}</strong>
                      {fact.onlyIfAsked && <Badge tone="warn" icon="lock">Only if asked</Badge>}
                    </Row>
                    <p style={{ margin: "var(--s-2) 0", whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{fact.body}</p>
                    <div className="ui-muted">{fact.draftUses === 0 ? "Not used in a draft yet" : `Given to ${fact.draftUses} ${fact.draftUses === 1 ? "draft" : "drafts"}`}</div>
                  </Grow>
                  <Row gap={2}>
                    <Button size="sm" icon="edit" onClick={() => setEditing({ fact })}>Edit</Button>
                    <IconButton icon="trash" variant="danger" label={`Delete ${fact.title}`} disabled={api.busy} onClick={() => remove(fact)} />
                  </Row>
                </Row>
              </Card>
            </li>
          ))}
        </Stack>
      )}

      {missing.length > 0 && (
        <Row gap={2} role="group" aria-label="Common facts to add">
          <span className="ui-muted">Often added:</span>
          {missing.map((starter) => <Button key={starter.title} size="sm" icon="plus" onClick={() => setEditing({ fact: null, start: starter })}>{starter.title}</Button>)}
        </Row>
      )}

      {editing && <FactDialog fact={editing.fact} start={editing.start} onClose={() => setEditing(null)} />}
    </Stack>
  );
}
