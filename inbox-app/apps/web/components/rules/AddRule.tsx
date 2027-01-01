"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { RULE_EXAMPLES } from "@/components/assistant/examples";
import { Button, Dialog, Field, FormActions, Icon, LinkButton, Row, Stack, Textarea, useApi, useDisclosure } from "@/components/ui";
import { ACTION_FIELDS } from "./action-fields";
import { actionIcon } from "./action-chips";

/** "Add rule": say what you want in a box, pick an example, or fill in every field yourself. What the app can do is listed beside it. */
export function AddRule() {
  const dialog = useDisclosure();
  const api = useApi();
  const router = useRouter();
  const [text, setText] = useState("");
  const [examples, setExamples] = useState(false);
  const ready = text.trim().length >= 3;
  async function create() {
    if (!ready || api.busy) return;
    const result = await api.run<{ id: string }>("/api/assistant/drafts", { body: { request: text.trim() }, refresh: false });
    if (result.ok) router.push(`/rules/new?draft=${result.data.id}`);
  }
  return (
    <>
      <Button variant="primary" icon="plus" onClick={dialog.onOpen}>Add rule</Button>
      <Dialog open={dialog.open} onClose={dialog.onClose} title="Add a rule" size="lg">
        <div className="add-rules">
          <form onSubmit={(event) => { event.preventDefault(); void create(); }}>
            <Stack gap={3}>
              <Field label="Say which emails, and what should happen to them" hint="You see the rule before anything is created.">
                <Textarea
                  data-autofocus rows={5} value={text} maxLength={4000} onChange={(event) => setText(event.target.value)} placeholder={"Label urgent emails from customers “Urgent”\nForward receipts to my accountant"}
                  onKeyDown={(event) => { if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) { event.preventDefault(); void create(); } }}
                />
              </Field>
              <FormActions error={api.error}>
                <Button type="submit" variant="primary" icon="zap" loading={api.busy} disabled={!ready}>Create rule</Button>
                <Button icon="list" aria-expanded={examples} onClick={() => setExamples(!examples)}>Choose from examples</Button>
                <LinkButton variant="ghost" icon="edit" href="/rules/new?by=form">Fill it in myself</LinkButton>
              </FormActions>
              {examples && (
                <div className="add-rules-examples">
                  {RULE_EXAMPLES.map((example) => <button key={example} type="button" onClick={() => setText(example)}>{example}</button>)}
                  <Row><LinkButton size="sm" variant="ghost" href="/templates" iconEnd="arrow-right">All ready-made rules</LinkButton></Row>
                </div>
              )}
            </Stack>
          </form>
          <aside className="add-rules-actions">
            <h3>What a rule can do</h3>
            <ul>{Object.entries(ACTION_FIELDS).map(([type, field]) => <li key={type}><Icon name={actionIcon(type)} size={16} />{field.label}</li>)}</ul>
          </aside>
        </div>
      </Dialog>
    </>
  );
}
