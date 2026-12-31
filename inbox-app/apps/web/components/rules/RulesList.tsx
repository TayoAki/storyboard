"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Badge, Card, DropdownMenu, Grow, IconButton, LinkButton, Row, Stack, Switch, useApi, useConfirm, useToast } from "@/components/ui";
import type { ManagedRule } from "@app/db";
import { ManagedBadge } from "./ManagedNotice";
import { describeRule, type RuleLike } from "./summary";

export type ListedRule = RuleLike & { id: string; name: string; enabled: boolean };
export type Counts = { matches: number; neededApproval: number; undoneOrRejected: number };

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/**
 * The rules in the order they are checked. Each rule has Move up and Move
 * down buttons: ordinary buttons, so they work with a keyboard, a screen
 * reader and a finger alike. The new order shows at once and is then saved.
 */
export function RulesList({ rules, stats, sets, managed }: { /** The rules the app keeps, by rule id: they are changed on their own screen. */ managed: Record<string, ManagedRule>;  rules: ListedRule[]; stats: Record<string, Counts>; /** The set each rule is in, by rule id. */ sets: Record<string, { id: string; name: string; on: boolean }> }) {
  const api = useApi();
  const router = useRouter();
  const toast = useToast();
  const confirm = useConfirm();
  const saved = rules.map((rule) => rule.id).join("|");
  const [order, setOrder] = useState(() => rules.map((rule) => rule.id));
  const [announcement, setAnnouncement] = useState("");
  const refocus = useRef<{ id: string; direction: "up" | "down" } | null>(null);
  const list = useRef<HTMLDivElement>(null);

  // Follow the server whenever its order or its set of rules changes.
  useEffect(() => setOrder(saved ? saved.split("|") : []), [saved]);

  // Moving a card in the page drops keyboard focus; put it back on the button that was pressed
  // (or its neighbour, when the rule reached the top or bottom and that button switched off).
  useEffect(() => {
    const target = refocus.current;
    if (!target || !list.current) return;
    refocus.current = null;
    const buttons = [...list.current.querySelectorAll<HTMLButtonElement>(`[data-move="${CSS.escape(target.id)}"]`)];
    const same = buttons.find((button) => button.dataset.direction === target.direction);
    (same && !same.disabled ? same : buttons.find((button) => !button.disabled))?.focus();
  }, [order]);

  const byId = new Map(rules.map((rule) => [rule.id, rule]));
  const visible = order.map((id) => byId.get(id)).filter((rule): rule is ListedRule => Boolean(rule));

  async function move(rule: ListedRule, direction: "up" | "down") {
    const from = order.indexOf(rule.id);
    const to = from + (direction === "up" ? -1 : 1);
    if (from < 0 || to < 0 || to >= order.length) return;
    const next = [...order];
    next.splice(to, 0, ...next.splice(from, 1));
    const before = order;
    refocus.current = { id: rule.id, direction };
    setOrder(next);
    setAnnouncement(`${rule.name} moved ${direction}. Now ${to + 1} of ${next.length}.`);
    const result = await api.run("/api/rules/reorder", { body: { ids: next } });
    if (!result.ok) {
      setOrder(before);
      setAnnouncement(`${rule.name} could not be moved.`);
      toast.error("Could not save the new order", result.error);
    }
  }

  async function toggle(rule: ListedRule) {
    const result = await api.run(`/api/rules/${rule.id}`, { method: "PATCH", body: { enabled: !rule.enabled } });
    if (result.ok) toast.success(rule.enabled ? "Rule turned off" : "Rule turned on", rule.name);
    else toast.error("Could not change the rule", result.error);
  }

  async function duplicate(rule: ListedRule) {
    const result = await api.run<{ id: string; name: string }>(`/api/rules/${rule.id}/duplicate`);
    if (result.ok) toast({ title: `Created “${result.data.name}”`, description: "The copy is off until you turn it on. Learned patterns were not copied.", tone: "good", action: { label: "Edit it", onClick: () => router.push(`/rules/${result.data.id}`) } });
    else toast.error("Could not copy the rule", result.error);
  }

  async function remove(rule: ListedRule) {
    const ok = await confirm({
      title: `Delete the rule “${rule.name}”?`,
      message: "Emails it already handled stay as they are, and the rule stops at once. You can bring it back, with its learned patterns, from Deleted rules.",
      confirmLabel: "Delete rule",
      danger: true,
    });
    if (!ok) return;
    const result = await api.run(`/api/rules/${rule.id}`, { method: "DELETE" });
    if (result.ok) toast({ title: "Rule deleted", description: rule.name, tone: "good", action: { label: "Deleted rules", onClick: () => router.push("/rules/deleted") } });
    else toast.error("Could not delete the rule", result.error);
  }

  return (
    <div ref={list}>
      <div className="ui-sr-only" role="status" aria-live="polite">{announcement}</div>
      <Stack gap={3} as="ol" style={{ listStyle: "none", margin: 0, padding: 0 }}>
        {visible.map((rule, index) => {
          const text = describeRule(rule);
          const set = sets[rule.id];
          const kept = managed[rule.id];
          const counts = stats[rule.id] ?? { matches: 0, neededApproval: 0, undoneOrRejected: 0 };
          return (
            <li key={rule.id}>
              <Card>
                <Row align="start" gap={3} nowrap>
                  <Stack gap={1} align="center">
                    <IconButton icon="chevron-up" label={`Move ${rule.name} up`} size="sm" disabled={index === 0} data-move={rule.id} data-direction="up" onClick={() => move(rule, "up")} />
                    <span className="ui-muted" aria-hidden="true">{index + 1}</span>
                    <IconButton icon="chevron-down" label={`Move ${rule.name} down`} size="sm" disabled={index === visible.length - 1} data-move={rule.id} data-direction="down" onClick={() => move(rule, "down")} />
                  </Stack>
                  <Grow>
                    <Row align="start" gap={3}>
                      <Grow style={{ flexBasis: 280 }}>
                        <Row gap={2}>
                          <Link href={`/rules/${rule.id}`}><strong>{rule.name}</strong></Link>
                          {rule.kind === "lead_source" && <Badge tone="info">Lead source</Badge>}
                          {kept && <ManagedBadge />}
                          {!rule.enabled && <Badge>Off</Badge>}
                          {set && <Link href={`/rules/sets/${set.id}`}><Badge tone={set.on ? "info" : "neutral"}>{set.on ? `Set: ${set.name}` : `Set “${set.name}” is off now`}</Badge></Link>}
                          {text.also && <Badge>Also checks below</Badge>}
                        </Row>
                        <div className="ui-muted">When an email {text.when}</div>
                        <div className="ui-muted">Then {text.then}</div>
                        <div className="ui-muted">Trust: {text.trust}</div>
                        <div style={{ marginTop: "var(--s-2)", fontSize: "var(--text-sm)" }}>
                          {counts.matches === 0 ? (
                            <span className="ui-muted">No emails matched in the last 7 days</span>
                          ) : (
                            <>
                              <strong>{plural(counts.matches, "email", "emails")}</strong> matched in the last 7 days · {counts.neededApproval} needed approval · {counts.undoneOrRejected} undone or rejected
                            </>
                          )}
                        </div>
                      </Grow>
                      <Row gap={2}>
                        {kept && <LinkButton size="sm" href={kept.href} iconEnd="arrow-right" aria-label={`Open ${kept.screen} for ${rule.name}`}>{kept.screen}</LinkButton>}
                        {!kept && <Switch label={rule.enabled ? "On" : "Off"} aria-label={`Rule ${rule.name} is on`} checked={rule.enabled} disabled={api.busy} onChange={() => toggle(rule)} />}
                        <DropdownMenu
                          label={`Actions for ${rule.name}`}
                          placement="bottom-end"
                          trigger={<IconButton icon="more" label={`More actions for ${rule.name}`} />}
                          items={[
                            { label: kept ? "View" : "Edit", icon: kept ? "eye" : "edit", href: `/rules/${rule.id}` },
                            { label: "Recent emails", icon: "mail", href: `/rules/${rule.id}?tab=emails` },
                            { label: "Learned patterns", icon: "zap", href: `/rules/${rule.id}?tab=patterns` },
                            { label: "History", icon: "clock", href: `/rules/${rule.id}/history` },
                            ...(kept ? [] : [
                              { label: "Duplicate", icon: "copy" as const, onSelect: () => duplicate(rule) },
                              { type: "separator" as const },
                              { label: "Delete", icon: "trash" as const, danger: true, onSelect: () => remove(rule) },
                            ]),
                          ]}
                        />
                      </Row>
                    </Row>
                  </Grow>
                </Row>
              </Card>
            </li>
          );
        })}
      </Stack>
    </div>
  );
}
