"use client";

import type { TeamConversation } from "@app/db";
import { Badge, Button, Card, Field, Row, SegmentedControl, Select, Stack, useApi, useToast } from "@/components/ui";
import type { Colleague } from "./MemberActions";
import { STATUS, STATUS_OPTIONS } from "./text";

/** Who has the conversation and how far it is. */
export function ConversationPanel({ threadId, conversation, colleagues, meId, canAct }: { threadId: string; conversation: TeamConversation | null; colleagues: Colleague[]; meId: string; canAct: boolean }) {
  const api = useApi();
  const toast = useToast();
  const status = conversation?.status ?? "open";
  const change = async (body: { assigneeId?: string | null; status?: string }) => {
    const result = await api.run(`/api/team/conversations/${encodeURIComponent(threadId)}`, { method: "PATCH", body });
    if (!result.ok) toast.error("Not changed", result.error);
  };
  if (!canAct) {
    return <Card title="Who has it"><Row><Badge tone={STATUS[status].tone}>{STATUS[status].label}</Badge><span>{conversation?.assigneeName ?? "Nobody"}</span></Row></Card>;
  }
  return (
    <Card title="Who has it">
      <Stack gap={4}>
        <Field label="Assigned to">
          <Select value={conversation?.assigneeId ?? ""} disabled={api.busy} onChange={(event) => void change({ assigneeId: event.target.value || null })} options={[{ value: "", label: "Nobody" }, ...colleagues.map((person) => ({ value: person.id, label: person.id === meId ? `${person.name} (you)` : person.name }))]} />
        </Field>
        {conversation?.assigneeId !== meId && <Row><Button size="sm" icon="user" loading={api.busy} onClick={() => void change({ assigneeId: meId })}>Take it</Button></Row>}
        <Stack gap={1}>
          <SegmentedControl label="Status" size="sm" value={status} onChange={(value) => void change({ status: value })} options={STATUS_OPTIONS.map((option) => (option.value === "waiting" ? { ...option, label: "Waiting" } : option))} />
          <p className="ui-muted" style={{ margin: 0 }}>{STATUS[status].about}</p>
        </Stack>
      </Stack>
    </Card>
  );
}
