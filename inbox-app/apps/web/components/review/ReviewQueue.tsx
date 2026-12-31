"use client";

import type { ReviewItem } from "@app/db";
import { useEffect, useMemo, useState } from "react";
import { Button, ButtonGroup, Checkbox, Kbd, Row, Stack, Toolbar, useApi, useConfirm, useHotkeys, useToast } from "@/components/ui";
import { editableFill, isEditable, plural } from "@/components/activity/shared";
import { ApproveDialog, EditDialog } from "./dialogs";
import { EditFilledDialog } from "./EditFilledDialog";
import { previewOf, type Edit } from "./preview";
import { ReviewCard } from "./ReviewCard";
import "@/components/activity/activity.css";

type GroupBy = "rule" | "sender" | "none";
type BulkResponse = { done: number; failed: number; results: { id: string; ok: boolean; outcome: string; message?: string; runAt?: string }[] };

/** The review queue: grouped cards, multi-select with bulk approve and reject, and a keyboard workflow. */
export function ReviewQueue({ items, from }: { items: ReviewItem[]; from: string }) {
  const api = useApi();
  const toast = useToast();
  const confirm = useConfirm();
  const [groupBy, setGroupBy] = useState<GroupBy>("rule");
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [activeId, setActiveId] = useState<string | null>(items[0]?.id ?? null);
  const [edits, setEdits] = useState<Record<string, Edit>>({});
  const [editing, setEditing] = useState<string | null>(null);
  /** Ids waiting in the "send these emails?" dialog. */
  const [sending, setSending] = useState<string[] | null>(null);

  const groups = useMemo(() => {
    const result: { key: string; label: string; items: ReviewItem[] }[] = [];
    for (const item of items) {
      const key = groupBy === "rule" ? (item.rule_id ?? "none") : groupBy === "sender" ? item.from_email : "all";
      const label = groupBy === "rule" ? (item.rule_name ? `Rule “${item.rule_name}”` : "No rule") : groupBy === "sender" ? item.from_email : "Everything";
      let group = result.find((entry) => entry.key === key);
      if (!group) result.push((group = { key, label, items: [] }));
      group.items.push(item);
    }
    return result;
  }, [items, groupBy]);
  /** Items in the order they are shown, which is the order j and k move through. */
  const ordered = useMemo(() => groups.flatMap((group) => group.items), [groups]);
  const byId = useMemo(() => new Map(items.map((item) => [item.id, item])), [items]);

  // The list refreshes on its own. Drop selections and edits for items that are gone, and keep a valid active item.
  useEffect(() => {
    setSelected((current) => {
      const next = new Set([...current].filter((id) => byId.has(id)));
      return next.size === current.size ? current : next;
    });
    setActiveId((current) => (current && byId.has(current) ? current : (ordered[0]?.id ?? null)));
    if (editing && !byId.has(editing)) setEditing(null);
  }, [byId, ordered, editing]);

  const focusItem = (id: string | null) => {
    setActiveId(id);
    if (id) document.querySelector(`[data-review-id="${CSS.escape(id)}"]`)?.scrollIntoView({ block: "nearest" });
  };
  const move = (step: number) => {
    if (ordered.length === 0) return;
    const index = ordered.findIndex((item) => item.id === activeId);
    focusItem(ordered[Math.min(ordered.length - 1, Math.max(0, index + step))]!.id);
  };
  const toggle = (id: string, on?: boolean) =>
    setSelected((current) => {
      const next = new Set(current);
      if (on ?? !next.has(id)) next.add(id);
      else next.delete(id);
      return next;
    });

  /** Sends the decision for these ids and reports the outcome of each. */
  const submit = async (ids: string[], decision: "approve" | "reject") => {
    const index = ordered.findIndex((item) => item.id === activeId);
    const result = await api.run<BulkResponse>("/api/approvals/bulk", {
      body: { items: ids.map((id) => ({ id, decision, edited: decision === "approve" ? edits[id] : undefined })) },
    });
    setSending(null);
    if (!result.ok) return void toast.error(decision === "approve" ? "Could not approve" : "Could not reject", `${result.error} Nothing was lost: you can try again.`);
    const { done, failed, results } = result.data;
    const failedIds = new Set(results.filter((entry) => !entry.ok).map((entry) => entry.id));
    setSelected((current) => new Set([...current].filter((id) => failedIds.has(id))));
    const second = results.filter((entry) => entry.outcome === "needs_second");
    if (second.length > 0) toast.success(`Your approval of ${plural(second.length, "action")} is recorded`, second[0]!.message);
    if (done > second.length) toast.success(`${decision === "approve" ? "Approved" : "Rejected"} ${plural(done - second.length, "action")}`, decision === "approve" ? (results.some((entry) => entry.runAt) ? "Those with a delay are now listed under Scheduled. The rest run in a moment." : "They will run in a moment.") : "They will not run.");
    if (failed > 0) toast.error(`${plural(failed, "action")} could not be ${decision === "approve" ? "approved" : "rejected"}`, results.find((entry) => !entry.ok)?.message);
    // Move on to the next item that is still waiting.
    const remaining = ordered.filter((item) => !ids.includes(item.id) || failedIds.has(item.id));
    setActiveId(remaining[Math.min(index, remaining.length - 1)]?.id ?? null);
  };

  const approve = (ids: string[]) => {
    if (ids.length === 0 || api.busy) return;
    // Anything that sends email gets a last look first.
    if (ids.some((id) => previewOf(byId.get(id)!).kind === "send")) setSending(ids);
    else void submit(ids, "approve");
  };
  const reject = async (ids: string[]) => {
    if (ids.length === 0 || api.busy) return;
    if (ids.length > 1 && !(await confirm({ title: `Reject ${ids.length} actions?`, message: "They will not run. The emails stay as they are.", confirmLabel: "Reject all", danger: true }))) return;
    void submit(ids, "reject");
  };
  const edit = (id: string | null) => {
    const item = id ? byId.get(id) : undefined;
    if (!item) return;
    if (!isEditable(item)) return void toast({ title: "Nothing to edit", description: "This action has no text. You can approve or reject it." });
    setEditing(item.id);
  };

  const selection = [...selected].filter((id) => byId.has(id));
  const active = activeId && byId.has(activeId) ? [activeId] : [];
  useHotkeys(
    {
      j: () => move(1),
      k: () => move(-1),
      a: () => approve(active),
      r: () => void reject(active),
      e: () => edit(activeId),
      x: () => activeId && toggle(activeId),
      "shift+a": () => approve(selection),
      "shift+r": () => void reject(selection),
      Escape: () => setSelected(new Set()),
    },
    { enabled: items.length > 0 },
  );

  const allSelected = selection.length === items.length;
  const editingItem = editing ? byId.get(editing) : undefined;
  const EditForm = editingItem && editableFill(editingItem) ? EditFilledDialog : EditDialog;

  return (
    <Stack gap={4}>
      <Toolbar
        label="Review queue controls"
        end={
          <ButtonGroup label="Group by">
            <Button size="sm" aria-pressed={groupBy === "rule"} onClick={() => setGroupBy("rule")}>By rule</Button>
            <Button size="sm" aria-pressed={groupBy === "sender"} onClick={() => setGroupBy("sender")}>By sender</Button>
            <Button size="sm" aria-pressed={groupBy === "none"} onClick={() => setGroupBy("none")}>No groups</Button>
          </ButtonGroup>
        }
      >
        <Checkbox label={`Select all ${items.length}`} checked={allSelected} onChange={(event) => setSelected(event.target.checked ? new Set(items.map((item) => item.id)) : new Set())} />
        <span className="ui-muted act-key-hints">
          <Kbd>j</Kbd> <Kbd>k</Kbd> move · <Kbd>a</Kbd> approve · <Kbd>r</Kbd> reject · <Kbd>e</Kbd> edit · <Kbd>x</Kbd> select · <Kbd>?</Kbd> all shortcuts
        </span>
      </Toolbar>

      {groups.map((group) => {
        const ids = group.items.map((item) => item.id);
        const chosen = ids.filter((id) => selected.has(id)).length;
        return (
          <section key={group.key} aria-label={group.label}>
            {groupBy !== "none" && (
              <Row gap={3} style={{ marginBottom: "var(--s-2)" }}>
                <Checkbox
                  label={<strong>{group.label}</strong>}
                  checked={chosen === ids.length}
                  ref={(input) => {
                    if (input) input.indeterminate = chosen > 0 && chosen < ids.length;
                  }}
                  onChange={(event) => ids.forEach((id) => toggle(id, event.target.checked))}
                />
                <span className="ui-muted">{plural(ids.length, "action")}</span>
              </Row>
            )}
            <Stack gap={3}>
              {group.items.map((item) => (
                <ReviewCard
                  key={item.id}
                  item={item}
                  from={from}
                  edit={edits[item.id]}
                  active={item.id === activeId}
                  selected={selected.has(item.id)}
                  busy={api.busy}
                  onFocus={() => setActiveId(item.id)}
                  onSelect={(on) => toggle(item.id, on)}
                  onApprove={() => approve([item.id])}
                  onReject={() => void reject([item.id])}
                  onEdit={() => edit(item.id)}
                />
              ))}
            </Stack>
          </section>
        );
      })}

      {selection.length > 0 && (
        <div className="act-bulkbar" role="region" aria-label="Selected actions">
          <strong>{selection.length} selected</strong>
          <Button variant="primary" size="sm" icon="check" loading={api.busy} onClick={() => approve(selection)}>
            Approve {selection.length}
          </Button>
          <Button variant="danger" size="sm" disabled={api.busy} onClick={() => void reject(selection)}>
            Reject {selection.length}
          </Button>
          <Button variant="ghost" size="sm" onClick={() => setSelected(new Set())}>
            Clear
          </Button>
        </div>
      )}

      {editingItem && (
        <EditForm
          item={editingItem}
          edit={edits[editingItem.id]}
          from={from}
          onClose={() => setEditing(null)}
          onSave={(next) => {
            setEdits((current) => {
              const copy = { ...current };
              if (next) copy[editingItem.id] = next;
              else delete copy[editingItem.id];
              return copy;
            });
            setEditing(null);
          }}
        />
      )}
      {sending && (
        <ApproveDialog items={sending.map((id) => byId.get(id)).filter((item): item is ReviewItem => !!item)} edits={edits} from={from} busy={api.busy} onClose={() => setSending(null)} onApprove={() => void submit(sending, "approve")} />
      )}
    </Stack>
  );
}
