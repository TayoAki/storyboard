"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Badge, DropdownMenu, IconButton, Switch, useApi, useConfirm, useToast } from "@/components/ui";
import type { ManagedRule } from "@app/db";
import { cannotBeUndone } from "./actions";
import { actionChip, actionIcon } from "./action-chips";
import { describeRule, type RuleLike } from "./summary";

export type ListedRule = RuleLike & { id: string; name: string; enabled: boolean };
export type Counts = { matches: number; neededApproval: number; undoneOrRejected: number };

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/**
 * The rules in the order they are checked: on or off, which emails, and what
 * is done with them. "Move up" and "Move down" are in each rule's menu; the
 * new order shows at once and is then saved.
 */
export function RulesList({ rules, stats, sets, managed }: { /** The rules the app keeps, by rule id: they are changed on their own screen. */ managed: Record<string, ManagedRule>;  rules: ListedRule[]; stats: Record<string, Counts>; /** The set each rule is in, by rule id. */ sets: Record<string, { id: string; name: string; on: boolean }> }) {
  const api = useApi();
  const router = useRouter();
  const toast = useToast();
  const confirm = useConfirm();
  const saved = rules.map((rule) => rule.id).join("|");
  const [order, setOrder] = useState(() => rules.map((rule) => rule.id));
  const [announcement, setAnnouncement] = useState("");

  // Follow the server whenever its order or its set of rules changes.
  useEffect(() => setOrder(saved ? saved.split("|") : []), [saved]);

  const byId = new Map(rules.map((rule) => [rule.id, rule]));
  const visible = order.map((id) => byId.get(id)).filter((rule): rule is ListedRule => Boolean(rule));

  async function move(rule: ListedRule, direction: "up" | "down") {
    const from = order.indexOf(rule.id);
    const to = from + (direction === "up" ? -1 : 1);
    if (from < 0 || to < 0 || to >= order.length) return;
    const next = [...order];
    next.splice(to, 0, ...next.splice(from, 1));
    const before = order;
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
    <div>
      <div className="ui-sr-only" role="status" aria-live="polite">{announcement}</div>
      <ol className="rules-table" aria-label="Rules, in the order they are checked">
        <li data-head aria-hidden="true"><span>On</span><span>Name</span><span>Which emails</span><span>What it does</span><span /></li>
        {visible.map((rule, index) => {
          const text = describeRule(rule);
          const set = sets[rule.id];
          const kept = managed[rule.id];
          const matches = stats[rule.id]?.matches ?? 0;
          return (
            <li key={rule.id} data-off={!rule.enabled || undefined}>
              <span className="rules-switch">{kept ? <Badge>Auto</Badge> : <Switch label={<span className="ui-sr-only">Rule {rule.name} is on</span>} checked={rule.enabled} disabled={api.busy} onChange={() => toggle(rule)} />}</span>
              <div className="rules-name">
                <Link href={`/rules/${rule.id}`}>{rule.name}</Link>
                {matches > 0 && <div className="ui-muted">{plural(matches, "email", "emails")} this week</div>}
                {set && <div><Link href={`/rules/sets/${set.id}`}><Badge tone={set.on ? "info" : "neutral"}>{set.on ? `Set: ${set.name}` : `Set “${set.name}” is off now`}</Badge></Link></div>}
                {kept && <div><Link href={kept.href} className="rules-kept">Change its settings</Link></div>}
              </div>
              <div className="rules-when" title={text.when}>{rule.instructions?.trim() || `${text.when.charAt(0).toUpperCase()}${text.when.slice(1)}`}</div>
              <div className="rules-then">
                {rule.kind === "lead_source" && <Badge icon="send" tone="info">Email the lead</Badge>}
                {(rule.actions ?? []).map((action, n) => <Badge key={n} icon={actionIcon(action.type)} tone={cannotBeUndone(action.type) ? "warn" : action.type === "label" ? "info" : "neutral"}>{actionChip(action)}</Badge>)}
              </div>
              <div className="rules-menu">
                <DropdownMenu
                  label={`Actions for ${rule.name}`} placement="bottom-end" trigger={<IconButton icon="more" label={`More actions for ${rule.name}`} />}
                  items={[
                    { label: kept ? "View" : "Edit", icon: kept ? "eye" : "edit", href: `/rules/${rule.id}` },
                    { label: "Recent emails", icon: "mail", href: `/rules/${rule.id}?tab=emails` },
                    { label: "Learned patterns", icon: "zap", href: `/rules/${rule.id}?tab=patterns` },
                    { label: "History", icon: "clock", href: `/rules/${rule.id}/history` },
                    { type: "separator" },
                    { label: "Move up", icon: "chevron-up", disabled: index === 0, onSelect: () => void move(rule, "up") },
                    { label: "Move down", icon: "chevron-down", disabled: index === visible.length - 1, onSelect: () => void move(rule, "down") },
                    ...(kept ? [] : [
                      { type: "separator" as const },
                      { label: "Duplicate", icon: "copy" as const, onSelect: () => duplicate(rule) },
                      { label: "Delete", icon: "trash" as const, danger: true, onSelect: () => remove(rule) },
                    ]),
                  ]}
                />
              </div>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
