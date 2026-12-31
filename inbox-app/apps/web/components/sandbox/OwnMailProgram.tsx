"use client";

import { useState } from "react";
import { Button, Checkbox, Combobox, Dialog, DropdownMenu, Field, Stack, useApi, useConfirm, useDisclosure, useToast } from "@/components/ui";

type Op = "add_label" | "remove_label" | "archive" | "unarchive" | "mark_spam" | "unmark_spam";
type Props = { messageId: string; subject: string; labels: string[]; archived: boolean; spam: boolean; /** Labels to offer. */ choices: string[] };

/** Sandbox: act on an email as the user would in their own mail program, past the app. */
export function OwnMailProgram({ messageId, subject, labels, archived, spam, choices }: Props) {
  const api = useApi();
  const toast = useToast();
  const adding = useDisclosure();
  const [label, setLabel] = useState("");
  const [wholeThread, setWholeThread] = useState(false);

  async function act(op: Op, name?: string, thread = false) {
    const result = await api.run<{ changed: number }>("/api/ingest/sandbox/act", { body: { messageId, op, label: name, wholeThread: thread } });
    if (!result.ok) toast.error("That did not work", result.error);
    else toast.success("Done in your mail program", result.data?.changed === 0 ? "It was already like that." : "The app has not been told.");
    return result.ok;
  }

  return (
    <>
      <DropdownMenu
        label={`Do something with “${subject}” in my mail program`}
        trigger={<Button size="sm" icon="mail" iconEnd="chevron-down" loading={api.busy}>In my mail program</Button>}
        items={[
          { label: "Add a label…", icon: "tag", onSelect: () => { setLabel(""); setWholeThread(false); adding.onOpen(); } },
          ...labels.map((name) => ({ label: `Take off “${name}”`, icon: "close" as const, onSelect: () => void act("remove_label", name) })),
          archived ? { label: "Move to the inbox", icon: "inbox", onSelect: () => void act("unarchive") } : { label: "Archive", icon: "archive", onSelect: () => void act("archive") },
          spam ? { label: "Not spam", icon: "shield", onSelect: () => void act("unmark_spam") } : { label: "Mark as spam", icon: "shield", onSelect: () => void act("mark_spam") },
        ]}
      />
      <Dialog
        open={adding.open} onClose={adding.onClose} title="Add a label in my mail program" size="sm"
        footer={<><Button onClick={adding.onClose}>Cancel</Button><Button variant="primary" loading={api.busy} disabled={!label.trim()} onClick={async () => { if (await act("add_label", label.trim(), wholeThread)) adding.onClose(); }}>Add</Button></>}
      >
        <Stack gap={4}>
          <Field label="Label"><Combobox options={choices.map((name) => ({ value: name, label: name }))} value={label} onChange={setLabel} allowCustom placeholder="Receipts" /></Field>
          <Checkbox label="The whole conversation" hint="Gmail does this when you label from the list." checked={wholeThread} onChange={(event) => setWholeThread(event.target.checked)} />
        </Stack>
      </Dialog>
    </>
  );
}

/** Sandbox: lose the mailbox's history, to see how the app recovers. */
export function ForgetHistory() {
  const api = useApi();
  const toast = useToast();
  const confirm = useConfirm();
  return (
    <Button size="sm" loading={api.busy} onClick={async () => {
      if (!(await confirm({ title: "Forget the mailbox’s history?", message: "Gmail does this after about a week. What you changed in your mail program and the app has not seen yet is lost to it; Learning then says which time was missed.", confirmLabel: "Forget it" }))) return;
      const result = await api.run("/api/ingest/sandbox/forget");
      if (result.ok) toast.success("History forgotten");
      else toast.error("That did not work", result.error);
    }}>
      Forget the history
    </Button>
  );
}
