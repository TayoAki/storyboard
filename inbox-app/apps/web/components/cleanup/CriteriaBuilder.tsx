"use client";

import { describeCleanupCriteria, MAX_CONDITIONS, SAFETY_MAX_DAYS, SAFETY_MIN_DAYS, type CleanupCondition, type CleanupCriteria } from "@app/core";
import { Alert, Button, Card, Checkbox, Combobox, DropdownMenu, Field, Grow, IconButton, Input, Row, SegmentedControl, Select, Stack } from "@/components/ui";
import { WholeNumber } from "./WholeNumber";

type Kind = CleanupCondition["kind"];
const KIND_LABEL: Record<Kind, string> = {
  older_than: "Older than",
  from: "From a sender or domain",
  label: "Label",
  read: "Read or unread",
  bulk: "Looks like a newsletter or list mail",
  automated: "Sent by a machine",
  untouched: "Never changed by a rule",
};
const KIND_HINT: Partial<Record<Kind, string>> = {
  bulk: "Judged by the list headers every message in the conversation carries.",
  automated: "A no-reply style address, or mail marked as sent automatically.",
  untouched: "No rule of this app archived, labelled or otherwise changed it.",
};
const FRESH: Record<Kind, CleanupCondition> = {
  older_than: { kind: "older_than", amount: 6, unit: "months" },
  from: { kind: "from", value: "" },
  label: { kind: "label", label: "", has: true },
  read: { kind: "read", state: "unread" },
  bulk: { kind: "bulk" },
  automated: { kind: "automated" },
  untouched: { kind: "untouched" },
};

function ConditionFields({ condition, onChange, labels }: { condition: CleanupCondition; onChange: (next: CleanupCondition) => void; labels: string[] }) {
  switch (condition.kind) {
    case "older_than":
      return (
        <Row gap={2} nowrap>
          <div style={{ width: 132 }}>
            <WholeNumber aria-label="How many" min={1} max={condition.unit === "days" ? 3650 : 120} value={condition.amount} onValue={(amount) => onChange({ ...condition, amount })} />
          </div>
          <div style={{ width: 120 }}>
            <Select aria-label="Days or months" value={condition.unit} onChange={(event) => onChange({ ...condition, unit: event.target.value as "days" | "months", amount: event.target.value === "months" ? Math.min(120, condition.amount) : condition.amount })} options={[{ value: "days", label: "days" }, { value: "months", label: "months" }]} />
          </div>
        </Row>
      );
    case "from":
      return <Input aria-label="Sender address or domain" placeholder="news@shop.com or shop.com" value={condition.value} onChange={(event) => onChange({ ...condition, value: event.target.value })} />;
    case "label":
      return (
        <Row gap={2}>
          <div style={{ width: 150 }}>
            <Select aria-label="Has or does not have" value={condition.has ? "has" : "lacks"} onChange={(event) => onChange({ ...condition, has: event.target.value === "has" })} options={[{ value: "has", label: "has" }, { value: "lacks", label: "does not have" }]} />
          </div>
          <Grow style={{ flexBasis: 160 }}>
            <Combobox aria-label="Label name" allowCustom placeholder="Label name" options={labels.map((label) => ({ value: label, label }))} value={condition.label} onChange={(value) => onChange({ ...condition, label: value })} />
          </Grow>
        </Row>
      );
    case "read":
      return <SegmentedControl label="Read or unread" size="sm" value={condition.state} onChange={(state) => onChange({ ...condition, state })} options={[{ value: "unread", label: "Unread" }, { value: "read", label: "Read" }]} />;
    default:
      return <div className="ui-muted">{KIND_HINT[condition.kind]}</div>;
  }
}

/** The conditions, how they combine, and what is always left alone. Shows the result as one sentence. */
export function CriteriaBuilder({ value, onChange, labels }: { value: CleanupCriteria; onChange: (next: CleanupCriteria) => void; labels: string[] }) {
  const setCondition = (index: number, next: CleanupCondition) => onChange({ ...value, conditions: value.conditions.map((condition, at) => (at === index ? next : condition)) });
  const used = new Set(value.conditions.map((condition) => condition.kind));
  // One of each, except senders and labels, which can be listed several times.
  const addable = (Object.keys(KIND_LABEL) as Kind[]).filter((kind) => kind === "from" || kind === "label" || !used.has(kind));
  const full = value.conditions.length >= MAX_CONDITIONS;

  return (
    <Stack gap={4}>
      <Row gap={3}>
        <SegmentedControl label="Where to look" value={value.scope} onChange={(scope) => onChange({ ...value, scope })} options={[{ value: "inbox", label: "In the inbox", icon: "inbox" }, { value: "anywhere", label: "Anywhere", icon: "mail" }]} />
        {value.conditions.length > 1 && (
          <SegmentedControl label="How conditions combine" value={value.mode} onChange={(mode) => onChange({ ...value, mode })} options={[{ value: "all", label: "Match all" }, { value: "any", label: "Match any" }]} />
        )}
      </Row>

      <Stack gap={2}>
        {value.conditions.map((condition, index) => (
          <Card key={index}>
            <Row gap={2} align="center" nowrap>
              <Grow>
                <Row gap={3} align="center">
                  <strong style={{ flex: "0 0 auto", minWidth: 0 }}>{KIND_LABEL[condition.kind]}</strong>
                  <Grow style={{ flexBasis: 220 }}>
                    <ConditionFields condition={condition} onChange={(next) => setCondition(index, next)} labels={labels} />
                  </Grow>
                </Row>
              </Grow>
              <IconButton icon="close" label={`Remove condition: ${KIND_LABEL[condition.kind]}`} onClick={() => onChange({ ...value, conditions: value.conditions.filter((_, at) => at !== index) })} />
            </Row>
          </Card>
        ))}
        <Row>
          <DropdownMenu
            label="Conditions you can add"
            trigger={<Button icon="plus" disabled={full || addable.length === 0}>Add a condition</Button>}
            items={addable.map((kind) => ({ label: KIND_LABEL[kind], onSelect: () => onChange({ ...value, conditions: [...value.conditions, FRESH[kind]] }) }))}
          />
          {full && <span className="ui-muted">At most {MAX_CONDITIONS} conditions.</span>}
        </Row>
      </Stack>

      <Card title="Always left alone" description="These apply whatever the conditions say.">
        <Stack gap={3}>
          <Checkbox label="Starred conversations" checked={value.excludeStarred} onChange={(event) => onChange({ ...value, excludeStarred: event.target.checked })} />
          <Checkbox label="Conversations you replied to" checked={value.excludeReplied} onChange={(event) => onChange({ ...value, excludeReplied: event.target.checked })} />
          <Field label="Anything with mail from the last (days)" hint={`A safety window. You can shorten it to ${SAFETY_MIN_DAYS} day, but not switch it off.`}>
            <WholeNumber style={{ maxWidth: 160 }} min={SAFETY_MIN_DAYS} max={SAFETY_MAX_DAYS} value={value.safetyDays} onValue={(safetyDays) => onChange({ ...value, safetyDays })} />
          </Field>
        </Stack>
      </Card>

      <Alert tone="info" title="In plain words">
        {describeCleanupCriteria(value)}
      </Alert>
    </Stack>
  );
}
