"use client";

import type { RuleDraft } from "@app/db";
import { Button, DropdownMenu, Field, Grow, IconButton, Input, Row, Stack, Textarea } from "@/components/ui";
import { ACTION_CHOICES, type DraftAction, type DraftActionType } from "./rule-draft";

const labelOf = (type: string) => ACTION_CHOICES.find((choice) => choice.type === type)?.label ?? type;

/** The ordered list of things a rule does. Each can be edited or removed; more can be added. */
export function ActionsEditor({ actions, onChange }: { actions: RuleDraft["actions"]; onChange: (actions: RuleDraft["actions"]) => void }) {
  const setParam = (index: number, key: string, value: string) =>
    onChange(actions.map((action, at) => (at === index ? { ...action, params: { ...action.params, [key]: value } } : action)));
  const remove = (index: number) => onChange(actions.filter((_, at) => at !== index));
  const add = (type: DraftActionType) => {
    const fresh: DraftAction = type === "label" ? { type, params: { label: "" } } : type === "forward" ? { type, params: { to: "" } } : type === "reply" ? { type, params: { body: "" } } : { type };
    onChange([...actions, fresh]);
  };
  const available = ACTION_CHOICES.filter((choice) => choice.type === "label" || !actions.some((action) => action.type === choice.type));

  return (
    <Stack gap={3}>
      {actions.length === 0 && <p className="ui-muted">Nothing yet. Add something for the rule to do.</p>}
      {actions.map((action, index) => (
        <Row key={index} align="start" gap={2} nowrap>
          <Grow>
            {action.type === "label" && (
              <Field label="Add a label">
                <Input value={action.params?.label ?? ""} onChange={(event) => setParam(index, "label", event.target.value)} placeholder="Receipts" maxLength={60} />
              </Field>
            )}
            {action.type === "forward" && (
              <Field label="Forward to" hint="An address you choose. The assistant never fills this in unless you typed it.">
                <Input type="email" value={action.params?.to ?? ""} onChange={(event) => setParam(index, "to", event.target.value)} placeholder="books@yourcompany.com" />
              </Field>
            )}
            {action.type === "reply" && (
              <Field label="Send a fixed reply" hint="Sent to the sender exactly as written.">
                <Textarea value={action.params?.body ?? ""} onChange={(event) => setParam(index, "body", event.target.value)} rows={3} maxLength={5000} />
              </Field>
            )}
            {action.type === "draft_reply" && (
              <Field label="Draft a reply for me to review" optional hint="What the draft should say. It is saved as a draft, never sent.">
                <Input value={action.params?.guidance ?? ""} onChange={(event) => setParam(index, "guidance", event.target.value)} maxLength={1000} />
              </Field>
            )}
            {!["label", "forward", "reply", "draft_reply"].includes(action.type) && <div style={{ padding: "var(--s-2) 0", fontWeight: 600 }}>{labelOf(action.type)}</div>}
          </Grow>
          <IconButton icon="trash" label={`Remove: ${labelOf(action.type)}`} onClick={() => remove(index)} />
        </Row>
      ))}
      {available.length > 0 && (
        <Row>
          <DropdownMenu
            label="Add something to do"
            placement="bottom-start"
            trigger={<Button size="sm" icon="plus">Add something to do</Button>}
            items={available.map((choice) => ({ label: choice.label, onSelect: () => add(choice.type) }))}
          />
        </Row>
      )}
    </Stack>
  );
}
