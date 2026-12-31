"use client";

import { useEffect, useState } from "react";
import { Button, DropdownMenu } from "@/components/ui";

type Snippet = { id: string; title: string; body: string };

/**
 * "Insert a saved reply". Saved replies belong to another part of the app;
 * this asks for them once and shows nothing at all when that part is not
 * there (404), fails, or has none.
 */
// Asked once per page load, however often the editor is shown again (after an undo, say).
let loaded: Promise<Snippet[]> | null = null;
const loadSnippets = () =>
  (loaded ??= fetch("/api/drafting/snippets", { cache: "no-store" })
    .then(async (response) => (response.ok ? response.json() : null))
    .then((data) => {
      if (!data || !Array.isArray(data.snippets)) return [];
      return data.snippets
        .filter((entry: any) => entry && typeof entry.title === "string" && typeof entry.body === "string" && entry.body)
        .slice(0, 50)
        .map((entry: any, index: number): Snippet => ({ id: String(entry.id ?? index), title: entry.title || "Untitled", body: entry.body }));
    })
    .catch(() => []));

export function SnippetMenu({ onInsert, disabled }: { onInsert: (text: string) => void; disabled?: boolean }) {
  const [snippets, setSnippets] = useState<Snippet[]>([]);
  useEffect(() => {
    let alive = true;
    void loadSnippets().then((list) => alive && setSnippets(list));
    return () => {
      alive = false;
    };
  }, []);
  if (snippets.length === 0) return null;
  return (
    <DropdownMenu
      label="Saved replies"
      trigger={<Button size="sm" variant="ghost" icon="plus" disabled={disabled}>Insert a saved reply</Button>}
      items={snippets.map((snippet) => ({ label: snippet.title.slice(0, 80), onSelect: () => onInsert(snippet.body) }))}
    />
  );
}
