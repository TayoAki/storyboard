"use client";

import Link from "next/link";
import { useState } from "react";
import { Avatar, Button, Card, Checkbox, EmptyState, Grow, LinkButton, Row, Stack, useApi, useToast } from "@/components/ui";
import type { CategorySuggestion } from "@app/db";
import { CategoryTag } from "./CategoryTag";
import { plural, sure } from "./text";

type Item = Omit<CategorySuggestion, "createdAt">;

/** What the AI was not sure enough about to decide by itself. */
export function SuggestionList({ suggestions }: { suggestions: Item[] }) {
  const api = useApi();
  const toast = useToast();
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const chosen = suggestions.filter((item) => picked.has(item.id));
  const all = suggestions.length > 0 && chosen.length === suggestions.length;

  async function decide(items: Item[], decision: "accept" | "dismiss") {
    const result = await api.run<{ changed: number }>("/api/categories/suggestions", { body: { ids: items.map((item) => item.id), decision } });
    if (!result.ok) return void toast.error("That did not work", result.error);
    const who = items.length === 1 ? items[0]!.email : plural(result.data.changed, "sender");
    toast.success(decision === "accept" ? `${who} sorted` : `Suggestion for ${who} dismissed`, decision === "dismiss" ? "The AI will not suggest the same category for them again." : undefined);
    setPicked(new Set());
  }

  if (suggestions.length === 0) {
    return <EmptyState icon="check-circle" title="No suggestions" description="When the AI sorts senders and is not sure about one, it asks you here." action={<LinkButton href="/categories">Categories</LinkButton>} />;
  }
  return (
    <Stack gap={3}>
      <Row gap={3} justify="between">
        <Checkbox label={`Select all ${suggestions.length}`} checked={all} onChange={(event) => setPicked(new Set(event.target.checked ? suggestions.map((item) => item.id) : []))} />
        <Row gap={2}>
          <Button size="sm" variant="primary" disabled={chosen.length === 0} loading={api.busy} onClick={() => decide(chosen, "accept")}>Accept selected</Button>
          <Button size="sm" disabled={chosen.length === 0} loading={api.busy} onClick={() => decide(chosen, "dismiss")}>Dismiss selected</Button>
        </Row>
      </Row>
      {suggestions.map((item) => (
        <Card key={item.id}>
          <Row gap={3} align="start">
            <Checkbox
              label={<span className="ui-sr-only">Select {item.email}</span>}
              checked={picked.has(item.id)}
              onChange={(event) => setPicked((now) => { const next = new Set(now); if (event.target.checked) next.add(item.id); else next.delete(item.id); return next; })}
            />
            <Avatar name={item.name || item.email} size={32} />
            <Grow style={{ flexBasis: 200 }}>
              <Link href={`/senders/${item.senderId}`}><strong style={{ overflowWrap: "anywhere" }}>{item.name || item.email}</strong></Link>
              <div className="ui-muted" style={{ overflowWrap: "anywhere" }}>{item.name ? `${item.email} · ` : ""}{plural(item.emails, "email")}</div>
              <Row gap={2} style={{ marginTop: "var(--s-2)" }}><CategoryTag name={item.categoryName} color={item.color} /> <span className="ui-muted">{sure(item.confidence)}</span></Row>
              {item.reason && <div style={{ marginTop: "var(--s-1)" }}>{item.reason}</div>}
            </Grow>
            <Row gap={2}>
              <Button size="sm" icon="check" loading={api.busy} onClick={() => decide([item], "accept")}>Accept</Button>
              <Button size="sm" variant="ghost" loading={api.busy} onClick={() => decide([item], "dismiss")}>Dismiss</Button>
            </Row>
          </Row>
        </Card>
      ))}
    </Stack>
  );
}
