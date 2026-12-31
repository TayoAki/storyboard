"use client";

import { Button, Row, Select } from "@/components/ui";
import { setBy } from "./text";
import { useAssign } from "./useAssign";

export type Choice = { id: string; name: string; color: string };
type Current = { id: string | null; name: string | null; source: string; ruleName: string | null; confidence: number | null; reason: string | null } | null;

const NONE = "none";

/** One sender's category, changeable in place, with who chose it. Used in the drawer and on the sender's own page. */
export function CategoryPicker({ sender, categories }: { sender: { id: string; email: string; category: Current }; categories: Choice[] }) {
  const { assign, release, busy } = useAssign();
  const { category } = sender;
  const value = category ? (category.id ?? NONE) : "";
  return (
    <div>
      <Row gap={2}>
        <Select
          aria-label={`Category for ${sender.email}`}
          style={{ width: "auto", minWidth: 180, maxWidth: "100%" }}
          value={value}
          disabled={busy}
          onChange={(event) => {
            const next = event.target.value;
            if (next === "") return;
            void assign([sender], next === NONE ? null : (categories.find((c) => c.id === next) ?? null));
          }}
          options={[...(category ? [] : [{ value: "", label: "Not sorted yet" }]), ...categories.map((c) => ({ value: c.id, label: c.name })), { value: NONE, label: "No category" }]}
        />
        {category?.source === "user" && <Button size="sm" variant="ghost" loading={busy} onClick={() => release([sender])}>Let rules and AI decide</Button>}
      </Row>
      {category && (
        <div className="ui-muted" style={{ marginTop: "var(--s-1)" }}>
          Chosen by: {setBy(category.source, category.ruleName, category.confidence)}
          {category.source === "ai" && category.reason ? `. ${category.reason}` : ""}
        </div>
      )}
    </div>
  );
}
