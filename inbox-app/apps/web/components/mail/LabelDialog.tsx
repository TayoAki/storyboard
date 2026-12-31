"use client";

import { useCallback, useState } from "react";
import { Badge, Button, Combobox, Dialog, Field, Row, Stack } from "@/components/ui";
import type { MailAction } from "./types";

type Props = {
  open: boolean;
  onClose: () => void;
  /** How many conversations the change applies to. */
  count: number;
  /** Labels the mailbox already has. */
  labels: string[];
  /** Labels on the chosen conversations, which can be taken off. */
  current: string[];
  onApply: (action: MailAction) => void;
};

/** Add a label (an existing one, or a new name) or take one off. */
export function LabelDialog({ open, onClose, count, labels, current, onApply }: Props) {
  const [name, setName] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const what = count === 1 ? "this conversation" : `${count.toLocaleString("en")} conversations`;
  const add = () => {
    const trimmed = name.trim();
    if (!trimmed) return setProblem("Type a label name, or choose one from the list.");
    if (trimmed.length > 100) return setProblem("A label name can have at most 100 characters.");
    onApply({ op: "add_label", label: trimmed });
    onClose();
  };
  // The dialog focuses its first control, the close button; the label box is where typing should start.
  const focusBox = useCallback((element: HTMLElement | null) => {
    if (element) setTimeout(() => element.querySelector<HTMLInputElement>('input[role="combobox"]')?.focus(), 0);
  }, []);
  return (
    <Dialog open={open} onClose={onClose} title="Labels" description={`Add a label to ${what}, or take one off.`} size="sm" footer={<Button onClick={onClose}>Close</Button>}>
      <Stack gap={4}>
        <form ref={focusBox} onSubmit={(event) => { event.preventDefault(); add(); }}>
          <Stack gap={2}>
            <Field label="Add a label" hint="Choose one you already use, or type a new name and press Enter." error={problem}>
              <Combobox options={labels.map((label) => ({ value: label, label }))} value={name} onChange={(value) => { setName(value); setProblem(null); }} allowCustom placeholder="Label name" empty="Press Enter to use this as a new label." />
            </Field>
            <Row><Button type="submit" variant="primary" icon="tag">Add label</Button></Row>
          </Stack>
        </form>
        {current.length > 0 && (
          <div>
            <div style={{ fontWeight: 600, marginBottom: "var(--s-2)" }}>Take a label off</div>
            <Row gap={2}>
              {current.map((label) => (
                <Button key={label} size="sm" iconEnd="close" onClick={() => { onApply({ op: "remove_label", label }); onClose(); }}>
                  <Badge tone="info">{label}</Badge><span className="ui-sr-only"> Remove</span>
                </Button>
              ))}
            </Row>
          </div>
        )}
      </Stack>
    </Dialog>
  );
}
