"use client";

import { useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import type { Choice } from "@/components/categories/CategoryPicker";
import { ArchiveRuns } from "@/components/senders/ArchiveRuns";
import type { BatchRow } from "@/components/senders/types";
import { useSenderActions } from "@/components/senders/useSenderActions";
import { Alert, Button, Dialog, DropdownMenu, IconButton, LinkButton, PageHeader, RadioGroup, Stack, Switch, Tooltip, useApi, useToast } from "@/components/ui";
import { useKept } from "@/components/useKept";
import { CategoryCard } from "./CategoryCard";
import type { BulkChoice, GroupSender, SenderGroup } from "./groups";
import "./cleanup.css";

type Props = {
  groups: SenderGroup[];
  categories: Choice[];
  batches: BatchRow[];
  autoNew: boolean;
  sorting: { id: string; total: number } | null;
  empty: ReactNode;
  children?: ReactNode;
};

/** One card per kind of sender. Open it to leave somebody out, press its button to put the mail of the rest away. */
export function BulkArchive({ groups, categories, batches, autoNew, sorting, empty, children }: Props) {
  const api = useApi();
  const toast = useToast();
  const router = useRouter();
  const actions = useSenderActions();
  const [action, setAction] = useKept<BulkChoice>("bulk-archive-action", "archive");
  const [open, setOpen] = useState<string | null | undefined>(undefined);
  const [skipped, setSkipped] = useState<Set<string>>(new Set());
  const [working, setWorking] = useState<string | null | undefined>(undefined);
  const [settings, setSettings] = useState(false);
  const [allRuns, setAllRuns] = useState(false);
  const unsorted = groups.find((group) => group.id === null)?.senders.length ?? 0;
  const noneSorted = groups.length > 0 && groups.every((group) => group.id === null);

  const sort = async () => {
    const result = await api.run("/api/categories/runs", { body: { scope: "uncategorised" } });
    if (!result.ok) toast.error("Could not start sorting", result.error);
  };
  const run = async (group: SenderGroup, senders: GroupSender[]) => {
    setWorking(group.id);
    await actions.archive(senders, { ask: false, action, name: group.name });
    setWorking(undefined);
  };
  const skip = (ids: string[], on: boolean) =>
    setSkipped((now) => {
      const next = new Set(now);
      for (const id of ids) on ? next.add(id) : next.delete(id);
      return next;
    });
  const sortButton = <Button variant={noneSorted ? "primary" : "secondary"} icon="zap" disabled={unsorted === 0} loading={api.busy || Boolean(sorting)} onClick={sort}>Sort with AI</Button>;

  return (
    <>
      <PageHeader
        title={<>Bulk archive <Tooltip content="Archives all mail from the senders in a category. You can undo each run."><IconButton icon="info" size="sm" label="What this does" /></Tooltip></>}
        actions={
          <>
            <Button icon="settings" onClick={() => setSettings(true)}>Settings</Button>
            {groups.length > 0 && !noneSorted && sortButton}
            <DropdownMenu
              label="More ways to clean up" trigger={<IconButton icon="more" label="More ways to clean up" />}
              items={[
                { label: "Clean up by condition", icon: "filter", href: "/cleanup/conditions" },
                { label: "Saved cleanups", icon: "star", href: "/cleanup/saved" },
                { label: "History", icon: "clock", href: "/cleanup/history" },
                { type: "separator" },
                { label: "Earlier runs", icon: "undo", onSelect: () => setAllRuns(true) },
                { label: "Edit categories", icon: "tag", href: "/categories" },
                { label: "Help", icon: "help", onSelect: () => { location.href = "/help/clean-up-old-mail"; } },
              ]}
            />
          </>
        }
      />
      <div className="bulk">
        {children}
        {sorting && <Alert tone="info" title="Sorting your senders" actions={<LinkButton size="sm" href={`/categories/run/${sorting.id}`}>See progress</LinkButton>}>They move into their categories here as it goes on.</Alert>}
        <ArchiveRuns batches={batches} all={allRuns} onAll={setAllRuns} />
        {groups.length === 0 && empty}
        {noneSorted && !sorting && (
          <section className="bulk-start">
            <h2>Sort your senders first</h2>
            <p>AI puts each sender in a category, such as Newsletters or Receipts. Then you can archive a whole category at once. It sees names, addresses and recent subjects, never the emails.</p>
            {sortButton}
          </section>
        )}
        {groups.map((group) => (
          <CategoryCard
            key={group.id ?? "none"} group={group} action={action} open={open === group.id} onToggle={() => setOpen(open === group.id ? undefined : group.id)}
            skipped={skipped} onSkip={skip} working={working === group.id || actions.busy} onRun={(senders) => void run(group, senders)} categories={categories}
          />
        ))}
      </div>
      <SettingsDialog open={settings} onClose={() => setSettings(false)} action={action} onAction={setAction} autoNew={autoNew} onSaved={() => router.refresh()} />
    </>
  );
}

function SettingsDialog({ open, onClose, action, onAction, autoNew, onSaved }: { open: boolean; onClose: () => void; action: BulkChoice; onAction: (action: BulkChoice) => void; autoNew: boolean; onSaved: () => void }) {
  const api = useApi();
  const toast = useToast();
  const [auto, setAuto] = useState(autoNew);
  const toggle = async (on: boolean) => {
    setAuto(on);
    const result = await api.run("/api/categories/settings", { method: "PUT", body: { autoNew: on } });
    if (result.ok) return onSaved();
    setAuto(!on);
    toast.error("Could not save", result.error);
  };
  return (
    <Dialog open={open} onClose={onClose} title="Bulk archive settings" footer={<Button variant="primary" onClick={onClose}>Done</Button>}>
      <Stack gap={5}>
        <RadioGroup
          label="What the button on a category does" name="bulk-action" value={action} onChange={(value) => onAction(value as BulkChoice)}
          options={[{ value: "archive", label: "Archive", hint: "Out of the inbox, still found by search." }, { value: "mark_read", label: "Mark as read", hint: "Stays in the inbox." }]}
        />
        <Switch label="Sort new senders by themselves" hint="A few minutes after someone writes for the first time." checked={auto} onChange={(event) => void toggle(event.target.checked)} />
      </Stack>
    </Dialog>
  );
}
