"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui";
import { CategoryDialog, CategoryRuleDialog, MergeDialog, type EditableCategory } from "./CategoryDialogs";

/** The buttons at the top of one category's page. */
export function CategoryActions({ category, others }: { category: EditableCategory; others: EditableCategory[] }) {
  const router = useRouter();
  const [open, setOpen] = useState<"edit" | "merge" | "rule" | null>(null);
  const close = () => setOpen(null);
  return (
    <>
      <Button icon="edit" onClick={() => setOpen("edit")}>Edit</Button>
      {others.length > 0 && <Button onClick={() => setOpen("merge")}>Merge</Button>}
      <Button variant="primary" icon="plus" onClick={() => setOpen("rule")}>New rule</Button>
      {open === "edit" && <CategoryDialog open category={category} onClose={close} />}
      {open === "rule" && <CategoryRuleDialog open category={category} onClose={close} />}
      <MergeDialog from={open === "merge" ? category : null} others={others} onClose={close} onDone={(id) => router.push(`/categories/${id}`)} />
    </>
  );
}
