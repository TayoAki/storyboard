"use client";

import { hasParts } from "@app/core";
import type { RuleDraft } from "@app/db";
import { Button, DropdownMenu, Grow, IconButton, Row, Stack } from "@/components/ui";
import { paramOf, type RuleActionType } from "@/lib/rule-actions";
import { ActionInput } from "../rules/ActionInput";
import { AiFill } from "../rules/AiFill";
import { fieldFor, valueOf } from "../rules/actions";
import { DelayControl } from "../rules/DelayControl";
import { addable, newAction, type DraftAction } from "./rule-draft";

/** The list of things a rule does. Each can be edited, delayed or removed; more can be added. Controls come from components/rules/action-fields.ts. */
export function ActionsEditor({ actions, onChange }: { actions: RuleDraft["actions"]; onChange: (actions: RuleDraft["actions"]) => void }) {
  const replace = (index: number, next: DraftAction) => onChange(actions.map((action, at) => (at === index ? next : action)));
  const available = addable(actions);

  return (
    <Stack gap={3}>
      {actions.length === 0 && <p className="ui-muted">Nothing yet. Add something for the rule to do.</p>}
      {actions.map((action, index) => {
        const field = fieldFor(action.type);
        const label = action.type === "label" ? "Add a label" : field.label;
        const param = paramOf(action.type as RuleActionType);
        return (
          <Row key={`${action.type}:${index}`} align="start" gap={2} nowrap>
            <Grow>
              <Stack gap={1}>
                {!(field.input && action.type === "label") && <strong>{label}</strong>}
                {field.input && param && (
                  <ActionInput
                    spec={action.type === "label" ? { kind: "text", label, placeholder: field.input.placeholder, required: true, maxLength: hasParts(valueOf(action)) ? 260 : 60 } : field.input}
                    value={valueOf(action)}
                    onChange={(value) => {
                      const { params, ...rest } = action;
                      replace(index, value || field.input?.required || action.type === "label" ? { ...rest, params: { ...params, [param]: value } } : rest);
                    }}
                  />
                )}
                {field.input && param && (
                  <AiFill
                    type={action.type}
                    param={param}
                    value={valueOf(action)}
                    onChange={(value) => replace(index, { ...action, params: { ...action.params, [param]: value } })}
                    allowed={action.allowed ?? []}
                    onAllowed={(allowed) => replace(index, { ...action, allowed })}
                  />
                )}
                {action.type === "forward" && (
                  <ActionInput
                    spec={{ kind: "longtext", label: "Note above the email", hint: "With a note, the email is sent on as text and its attachments stay behind.", maxLength: 1000 }}
                    value={action.params?.note ?? ""}
                    onChange={(note) => {
                      const { note: _note, ...params } = action.params ?? {};
                      replace(index, { ...action, params: note ? { ...params, note } : params });
                    }}
                  />
                )}
                {action.type !== "attach_files" && <DelayControl
                  what={label}
                  value={action.delayMinutes === undefined ? undefined : { delayMinutes: action.delayMinutes, cancelIf: action.cancelIf ?? [] }}
                  onChange={(timing) => {
                    const { delayMinutes: _delay, cancelIf: _cancel, ...rest } = action;
                    replace(index, timing ? { ...rest, delayMinutes: timing.delayMinutes, ...(timing.cancelIf.length ? { cancelIf: timing.cancelIf } : {}) } : rest);
                  }}
                />}
              </Stack>
            </Grow>
            <IconButton icon="trash" label={`Remove: ${label}`} onClick={() => onChange(actions.filter((_, at) => at !== index))} />
          </Row>
        );
      })}
      {available.length > 0 && (
        <Row>
          <DropdownMenu
            label="Add something to do"
            placement="bottom-start"
            trigger={<Button size="sm" icon="plus">Add something to do</Button>}
            items={available.map((type) => ({ label: type === "label" ? "Add a label" : fieldFor(type).label, onSelect: () => onChange([...actions, newAction(type)]) }))}
          />
        </Row>
      )}
    </Stack>
  );
}
