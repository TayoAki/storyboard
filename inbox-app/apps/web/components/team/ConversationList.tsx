"use client";

import type { TeamConversation } from "@app/db";
import Link from "next/link";
import { useState } from "react";
import { Avatar, Badge, Button, Card, Checkbox, EmptyState, Grow, RelativeTime, Row, Select, Stack, useApi, useToast } from "@/components/ui";
import type { Colleague } from "./MemberActions";
import { plural, STATUS, STATUS_OPTIONS, teamThreadHref } from "./text";

/** Conversations the team works on, with the same change for several at once. */
export function ConversationList({ items, colleagues, canAct, showAssignee = true }: { items: TeamConversation[]; colleagues: Colleague[]; canAct: boolean; showAssignee?: boolean }) {
  const api = useApi();
  const toast = useToast();
  const [chosen, setChosen] = useState<Set<string>>(() => new Set());
  const ids = items.filter((item) => chosen.has(item.threadId)).map((item) => item.threadId);
  const apply = async (change: { assigneeId?: string | null; status?: string }) => {
    const result = await api.run<{ done: number; problem: string | null }>("/api/team/conversations/bulk", { body: { threadIds: ids, change } });
    if (!result.ok) return void toast.error("Nothing was changed", result.error);
    if (result.data.problem) toast.error("Some were not changed", result.data.problem);
    toast.success(`${plural(result.data.done, "conversation")} changed`);
    setChosen(new Set());
  };
  if (items.length === 0) return <EmptyState icon="inbox" title="No conversations here" description="A conversation appears here once someone assigns it, comments on it or sets its status. Open one in Mail to start." />;
  return (
    <Stack gap={3}>
      {canAct && (
        <Row gap={2}>
          <Checkbox label={ids.length ? `${ids.length} chosen` : "Choose all"} checked={ids.length === items.length} onChange={(event) => setChosen(event.target.checked ? new Set(items.map((item) => item.threadId)) : new Set())} />
          {ids.length > 0 && (
            <>
              <div style={{ width: 210, maxWidth: "100%" }}><Select aria-label="Assign the chosen conversations" value="" placeholder="Assign to…" disabled={api.busy} onChange={(event) => event.target.value && void apply({ assigneeId: event.target.value === "none" ? null : event.target.value })} options={[{ value: "none", label: "Nobody" }, ...colleagues.map((person) => ({ value: person.id, label: person.name }))]} /></div>
              <div style={{ width: 210, maxWidth: "100%" }}><Select aria-label="Set the status of the chosen conversations" value="" placeholder="Set status…" disabled={api.busy} onChange={(event) => event.target.value && void apply({ status: event.target.value })} options={STATUS_OPTIONS} /></div>
              <Button size="sm" variant="ghost" onClick={() => setChosen(new Set())}>Clear</Button>
            </>
          )}
        </Row>
      )}
      <Card flush>
        <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>
          {items.map((item, index) => (
            <li key={item.threadId} style={{ padding: "var(--s-3) var(--s-4)", borderTop: index ? "1px solid var(--line)" : undefined }}>
              <Row align="start" gap={3} nowrap>
                {canAct && <Checkbox label={<span className="ui-sr-only">Choose “{item.subject || "(no subject)"}”</span>} checked={chosen.has(item.threadId)} onChange={(event) => setChosen((current) => { const next = new Set(current); if (event.target.checked) next.add(item.threadId); else next.delete(item.threadId); return next; })} />}
                <Grow style={{ minWidth: 0 }}>
                  <Link href={teamThreadHref(item.threadId)} style={{ fontWeight: 600, overflowWrap: "anywhere" }}>{item.subject || "(no subject)"}</Link>
                  <div className="ui-muted" style={{ overflowWrap: "anywhere" }}>{item.who}</div>
                  <Row gap={2} style={{ marginTop: "var(--s-1)" }}>
                    <Badge tone={STATUS[item.status].tone}>{STATUS[item.status].label}</Badge>
                    {showAssignee && (item.assigneeName ? <Row gap={1}><Avatar name={item.assigneeName} size={20} /><span>{item.assigneeName}</span></Row> : <span className="ui-muted">Nobody</span>)}
                    {item.comments > 0 && <span className="ui-muted">{plural(item.comments, "comment")}</span>}
                    <span className="ui-muted">since <RelativeTime value={item.statusAt} /></span>
                  </Row>
                </Grow>
              </Row>
            </li>
          ))}
        </ul>
      </Card>
    </Stack>
  );
}
