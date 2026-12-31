"use client";

import Link from "next/link";
import { useState } from "react";
import { Button, Card, DropdownMenu, EmptyState, IconButton, Table, useApi, useConfirm, useToast, type Column } from "@/components/ui";
import { CategoryDialog, MergeDialog, type EditableCategory } from "./CategoryDialogs";
import { ColorDot } from "./CategoryTag";
import { percent, plural } from "./text";

export type CategoryListRow = EditableCategory & { senders: number; recent: number; total: number };

/** The user's categories, with how many senders each has and how much of their mail it is. */
export function CategoryList({ categories, recentTotal }: { categories: CategoryListRow[]; recentTotal: number }) {
  const api = useApi();
  const toast = useToast();
  const confirm = useConfirm();
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<EditableCategory | null>(null);
  const [merging, setMerging] = useState<EditableCategory | null>(null);

  async function remove(category: CategoryListRow) {
    const ok = await confirm({
      title: `Delete the category “${category.name}”?`,
      message: category.senders ? `${plural(category.senders, "sender")} will have no category. To keep them together, merge it into another category instead.` : "No sender is in it.",
      confirmLabel: "Delete",
      danger: true,
    });
    if (!ok) return;
    const result = await api.run(`/api/categories/${category.id}`, { method: "DELETE" });
    if (result.ok) toast.success(`“${category.name}” deleted`);
    else toast.error("Could not delete the category", result.error);
  }

  const columns: Column<CategoryListRow>[] = [
    {
      key: "name", header: "Category", sortable: true,
      cell: (row) => (
        <div style={{ minWidth: 200 }}>
          <Link href={`/categories/${row.id}`} style={{ display: "inline-flex", alignItems: "center", gap: "var(--s-2)" }}><ColorDot color={row.color} /><strong>{row.name}</strong></Link>
          {row.description && <div className="ui-muted">{row.description}</div>}
        </div>
      ),
    },
    { key: "senders", header: "Senders", sortable: true, align: "right" },
    { key: "recent", header: "Emails, 30 days", sortable: true, align: "right" },
    { key: "share", header: "Share of mail", sortable: true, align: "right", sortValue: (row) => row.recent, cell: (row) => percent(row.recent, recentTotal) },
  ];

  return (
    <Card flush title="Your categories" actions={<Button size="sm" icon="plus" onClick={() => setAdding(true)}>New category</Button>}>
      <Table
        caption="Your categories"
        columns={columns}
        rows={categories}
        rowKey={(row) => row.id}
        empty={<EmptyState compact icon="tag" title="No categories" description="Add one to start sorting the people who write to you." />}
        rowActions={(row) => (
          <DropdownMenu
            label={`Actions for ${row.name}`}
            trigger={<IconButton size="sm" icon="more" label={`Actions for ${row.name}`} />}
            items={[
              { label: "Edit", icon: "edit", onSelect: () => setEditing(row) },
              { label: "Merge into another", icon: "arrow-right", disabled: categories.length < 2, onSelect: () => setMerging(row) },
              { type: "separator" },
              { label: "Delete", icon: "trash", danger: true, onSelect: () => void remove(row) },
            ]}
          />
        )}
      />
      {adding && <CategoryDialog open onClose={() => setAdding(false)} />}
      {editing && <CategoryDialog key={editing.id} open category={editing} onClose={() => setEditing(null)} />}
      {merging && <MergeDialog key={merging.id} from={merging} others={categories.filter((row) => row.id !== merging.id)} onClose={() => setMerging(null)} />}
    </Card>
  );
}
