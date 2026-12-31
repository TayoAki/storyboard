"use client";

import type { ApprovalRule, RoutedItem } from "@app/db";
import { useState } from "react";
import { Badge, Button, Card, CodeBlock, Field, FormActions, IconButton, LinkButton, RadioGroup, RelativeTime, Row, Select, Stack, useApi, useConfirm, useToast } from "@/components/ui";
import { describeAction } from "@/lib/labels";
import type { Colleague } from "./MemberActions";

type BulkAnswer = { results: { ok: boolean; outcome: string; message?: string }[] };

/** One waiting action with who has to decide it. The words that would be sent are shown in full before anyone can approve them. */
export function RoutedCard({ entry, mayDecide }: { entry: RoutedItem; mayDecide: boolean }) {
  const { item } = entry;
  const api = useApi();
  const confirm = useConfirm();
  const toast = useToast();
  const decide = async (decision: "approve" | "reject") => {
    if (decision === "approve" && item.tier >= 2 && !(await confirm({ title: "Approve sending this email?", message: "An email cannot be unsent.", confirmLabel: "Approve" }))) return;
    const result = await api.run<BulkAnswer>("/api/approvals/bulk", { body: { items: [{ id: item.id, decision }] } });
    const one = result.ok ? result.data.results[0] : null;
    if (!one?.ok) return void toast.error("Not decided", result.ok ? one?.message : result.error);
    toast.success(one.outcome === "needs_second" ? "Your approval is recorded" : decision === "approve" ? "Approved" : "Rejected", one.message);
  };
  const body = item.params.body;
  return (
    <Card title={describeAction(item.type, item.params)} description={<span style={{ overflowWrap: "anywhere" }}>{item.from_email}: “{item.subject || "(no subject)"}”</span>}
      footer={<Row>
        {entry.yours && <Button variant="primary" size="sm" icon="check" loading={api.busy} onClick={() => void decide("approve")}>Approve</Button>}
        {mayDecide && <Button size="sm" icon="close" loading={api.busy} onClick={() => void decide("reject")}>Reject</Button>}
        <LinkButton size="sm" variant="ghost" href={`/activity/${encodeURIComponent(item.decision_id)}`}>See the email</LinkButton>
      </Row>}>
      <Stack gap={3}>
        <Row gap={2}>
          <Badge tone="warn" icon="clock">{entry.waitsFor ? `Waits for ${entry.waitsFor}` : "Any member can decide"}</Badge>
          {entry.given.map((person) => <Badge key={person.at + person.name} tone="good" icon="check">{person.name} approved</Badge>)}
        </Row>
        {body && <CodeBlock>{item.params.subject ? `Subject: ${item.params.subject}\n\n${body}` : body}</CodeBlock>}
        <span className="ui-muted">{item.rule_name ? `Rule “${item.rule_name}”, ` : ""}<RelativeTime value={item.created_at} /></span>
      </Stack>
    </Card>
  );
}

type Draft = { ruleId: string; covers: "sends" | "all"; who: string; needed: "1" | "2" };
const ROLE_CHOICES = [{ value: "role:member", label: "Any member" }, { value: "role:admin", label: "Any admin (or the owner)" }, { value: "role:owner", label: "The owner" }];

export function ApprovalRuleForm({ existing, rules, colleagues }: { existing?: ApprovalRule; rules: { id: string; name: string }[]; colleagues: Colleague[] }) {
  const api = useApi();
  const [draft, setDraft] = useState<Draft>({ ruleId: existing?.ruleId ?? "", covers: existing?.covers ?? "sends", who: existing?.approverId ? `person:${existing.approverId}` : `role:${existing?.approverRole ?? "admin"}`, needed: existing?.needed === 2 ? "2" : "1" });
  const set = (patch: Partial<Draft>) => setDraft({ ...draft, ...patch });
  const person = draft.who.startsWith("person:");
  return (
    <Card>
      <form onSubmit={async (event) => {
        event.preventDefault();
        const id = draft.who.slice(draft.who.indexOf(":") + 1);
        const body = { ruleId: draft.ruleId || null, covers: draft.covers, approverId: person ? id : null, approverRole: person ? "admin" : id, needed: Number(draft.needed) };
        const result = await api.run(existing ? `/api/team/approval-rules/${existing.id}` : "/api/team/approval-rules", { method: existing ? "PUT" : "POST", body, refresh: false });
        if (result.ok) window.location.assign("/team/approvals/rules");
      }}>
        <Stack gap={5}>
          <RadioGroup label="What needs this approval" name="covers" value={draft.covers} onChange={(covers) => set({ covers: covers as Draft["covers"] })} options={[{ value: "sends", label: "Only what sends an email" }, { value: "all", label: "Every action that waits for approval" }]} />
          <Field label="From which rule"><Select value={draft.ruleId} onChange={(event) => set({ ruleId: event.target.value })} options={[{ value: "", label: "Every rule" }, ...rules.map((rule) => ({ value: rule.id, label: rule.name }))]} /></Field>
          <Field label="Who approves" hint={person ? "If this person leaves the team, any admin can approve instead." : undefined}><Select value={draft.who} onChange={(event) => set({ who: event.target.value })} options={[...ROLE_CHOICES, ...colleagues.map((colleague) => ({ value: `person:${colleague.id}`, label: colleague.name }))]} /></Field>
          <RadioGroup label="How many people" name="needed" value={draft.needed} onChange={(needed) => set({ needed: needed as Draft["needed"] })} options={[{ value: "1", label: "One is enough" }, { value: "2", label: "Two different people", hint: person ? "This person and anyone else who may approve. If someone edits the text, both have to approve the new words." : "If someone edits the text, both have to approve the new words." }]} />
          <FormActions error={api.error}><Button type="submit" variant="primary" loading={api.busy}>{existing ? "Save" : "Add"}</Button><LinkButton href="/team/approvals/rules">Cancel</LinkButton></FormActions>
        </Stack>
      </form>
    </Card>
  );
}

export function ApprovalRuleActions({ id, first, last }: { id: string; first: boolean; last: boolean }) {
  const api = useApi();
  const confirm = useConfirm();
  const url = `/api/team/approval-rules/${id}`;
  return (
    <Row gap={1} nowrap>
      <IconButton icon="chevron-up" label="Move up" disabled={first || api.busy} onClick={() => void api.run(url, { method: "PATCH", body: { move: "up" } })} />
      <IconButton icon="chevron-down" label="Move down" disabled={last || api.busy} onClick={() => void api.run(url, { method: "PATCH", body: { move: "down" } })} />
      <IconButton icon="trash" label="Remove" variant="danger" disabled={api.busy} onClick={async () => { if (await confirm({ title: "Remove this approval rule?", message: "What it covered is then decided by the next one that fits, or by any member.", confirmLabel: "Remove", danger: true })) void api.run(url, { method: "DELETE" }); }} />
    </Row>
  );
}
