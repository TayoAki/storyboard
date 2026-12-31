"use client";

import { Alert, Badge, Card, Checkbox, Field, RadioGroup, Row, Stack, TagInput, Textarea } from "@/components/ui";
import { hasParts } from "@app/core";
import { paramOf, type RuleActionType } from "@/lib/rule-actions";
import { cannotBeUndone, fieldFor, OFFERED } from "./actions";
import { AiFill } from "./AiFill";
import { ActionInput } from "./ActionInput";
import { DelayControl } from "./DelayControl";
import { showParts } from "@/lib/labels";
import { timingKey, type RuleDraft, type Timing } from "./draft";
import type { SectionProps } from "./WhenSection";

const PLACES: string[] = OFFERED.filter((type) => fieldFor(type).place);
const OTHERS: string[] = OFFERED.filter((type) => type !== "label" && !fieldFor(type).place);
type SetTiming = (keys: string[], timing: Timing | undefined, ...touched: string[]) => void;

/**
 * What the rule does. Every action comes from lib/rule-actions.ts, drawn from
 * its entry in action-fields.ts, so a new action needs no change here.
 */
export function ThenSection({ draft, set, error }: SectionProps) {
  const lead = draft.kind === "lead_source";
  const place = PLACES.find((type) => draft.chosen[type] !== undefined) ?? "stay";

  const without = (types: string[]) => ({
    chosen: Object.fromEntries(Object.entries(draft.chosen).filter(([type]) => !types.includes(type))),
    timing: Object.fromEntries(Object.entries(draft.timing).filter(([type]) => !types.includes(type))),
  });
  const setTiming: SetTiming = (keys, timing, ...touched) => {
    const next = Object.fromEntries(Object.entries(draft.timing).filter(([key]) => !keys.includes(key)));
    if (timing) for (const key of keys) next[key] = timing;
    set({ timing: next }, ...touched);
  };

  /** The parameter and the delay of a chosen action. */
  const details = (type: string) => {
    const field = fieldFor(type);
    const problem = error(`action.${type}`);
    const value = draft.chosen[type] ?? "";
    const change = (next: string) => set({ chosen: { ...draft.chosen, [type]: next } }, `action.${type}`);
    const param = paramOf(type as RuleActionType);
    // A category the AI chooses has no list to pick from.
    const control = field.input && !(field.input.kind === "choice" && hasParts(value));
    return (
      <Stack gap={2} style={{ paddingLeft: "var(--s-5)" }}>
        {control && <ActionInput spec={field.input!} value={value} onChange={change} error={problem} />}
        {!control && field.input && problem && <Alert tone="bad">{problem}</Alert>}
        {param && <AiFill type={type} param={param} value={value} onChange={change} allowed={draft.allowed[timingKey(type, value)] ?? []} onAllowed={(values) => set({ allowed: { ...draft.allowed, [timingKey(type, value)]: values } }, `action.${type}`)} />}
        {type === "forward" && (
          <>
            <Field label="Note above the email" optional hint="With a note, the email is sent on as text and its attachments stay behind.">
              <Textarea rows={2} value={draft.note} maxLength={1000} placeholder="For the books, please." onChange={(event) => set({ note: event.target.value }, "action.forward")} />
            </Field>
            <AiFill type="forward" param="note" value={draft.note} onChange={(note) => set({ note }, "action.forward")} allowed={[]} onAllowed={() => {}} />
          </>
        )}
        {type !== "attach_files" && <DelayControl what={field.label} value={draft.timing[type]} onChange={(timing) => setTiming([type], timing, `action.${type}`)} />}
        {!field.input && problem && <Alert tone="bad">{problem}</Alert>}
      </Stack>
    );
  };

  return (
    <Card
      title={lead ? "3. Also do" : "2. Then"}
      description={lead ? "Optional extras for the notification email itself, on top of emailing the lead." : "What should happen to a matching email? Pick one or more."}
    >
      <Stack gap={4}>
        {error("actions") && <Alert tone="bad">{error("actions")}</Alert>}
        <Labels draft={draft} set={set} error={error} setTiming={setTiming} />

        <Stack gap={2}>
          <RadioGroup
            label="Where should the email go?"
            name="place"
            value={place}
            onChange={(type) => {
              const rest = without(PLACES);
              set({ ...rest, chosen: type === "stay" ? rest.chosen : { ...rest.chosen, [type]: "" } }, "actions");
            }}
            options={[{ value: "stay", label: "Leave it in the inbox" }, ...PLACES.map((type) => ({ value: type, label: fieldFor(type).label, hint: fieldFor(type).help }))]}
          />
          {place !== "stay" && details(place)}
        </Stack>

        {OTHERS.filter((type) => type !== "attach_files" || draft.chosen.draft_reply !== undefined || draft.chosen.attach_files !== undefined).map((type) => {
          const field = fieldFor(type);
          const on = draft.chosen[type] !== undefined;
          return (
            <Stack gap={2} key={type}>
              <Row gap={3}>
                <Checkbox
                  label={field.label}
                  hint={field.help}
                  checked={on}
                  onChange={(event) => (event.target.checked ? set({ chosen: { ...draft.chosen, [type]: "" } }, "actions") : set(without(type === "draft_reply" ? [type, "attach_files"] : [type]), "actions"))}
                />
                {on && cannotBeUndone(type) && <Badge tone="warn">Sends email · cannot be undone</Badge>}
              </Row>
              {on && details(type)}
            </Stack>
          );
        })}
      </Stack>
    </Card>
  );
}

function Labels({ draft, set, error, setTiming }: SectionProps & { setTiming: SetTiming }) {
  const spec = fieldFor("label").input!;
  const keys = draft.labels.map((label) => timingKey("label", label));
  const timings = keys.map((key) => draft.timing[key]);
  const shared = timings.every((timing) => JSON.stringify(timing) === JSON.stringify(timings[0]));
  const change = (labels: string[]) => {
    // Drop the delay of a removed label; a new one waits as long as the others do.
    const wanted = new Set(labels.map((label) => timingKey("label", label)));
    const next: RuleDraft["timing"] = Object.fromEntries(Object.entries(draft.timing).filter(([key]) => !key.startsWith("label:") || wanted.has(key)));
    if (shared && timings[0]) for (const key of wanted) next[key] ??= timings[0];
    set({ labels, timing: next }, "actions", "action.label");
  };
  return (
    <Stack gap={2}>
      <Field label={spec.label} optional hint={spec.hint} error={error("action.label")}>
        <TagInput value={draft.labels} onChange={change} placeholder={draft.kind === "lead_source" ? "Lead" : spec.placeholder} max={5} />
      </Field>
      <AiFill adds type="label" param="label" value="" onChange={(label) => change([...new Set([...draft.labels, label])])} allowed={[]} onAllowed={() => {}} />
      {draft.labels.map((label, index) =>
        hasParts(label) ? (
          <Stack gap={1} key={`ai:${keys[index]}`}>
            <strong>“{showParts(label)}”</strong>
            <AiFill type="label" param="label" value={label} onChange={() => {}} allowed={draft.allowed[keys[index]!] ?? []} onAllowed={(values) => set({ allowed: { ...draft.allowed, [keys[index]!]: values } }, "action.label")} />
          </Stack>
        ) : null,
      )}
      {draft.labels.length > 0 && shared && <DelayControl what="Add labels" value={timings[0]} onChange={(timing) => setTiming(keys, timing, "action.label")} />}
      {!shared &&
        draft.labels.map((label, index) => (
          <Stack gap={1} key={keys[index]}>
            <strong>“{label}”</strong>
            <DelayControl what={`Add the label ${label}`} value={timings[index]} onChange={(timing) => setTiming([keys[index]!], timing, "action.label")} />
          </Stack>
        ))}
    </Stack>
  );
}
