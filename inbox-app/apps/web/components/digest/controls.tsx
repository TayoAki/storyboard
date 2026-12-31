"use client";

import { EVERY_DAY, DIGEST_SECTIONS } from "@app/core";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button, Dialog, Field, Input, Switch, useApi, useConfirm, useDisclosure, useToast } from "@/components/ui";

/** Queues one copy of a digest to the owner's own address, to see what it looks like. */
export function SendNowButton({ id, recipient, pending }: { id: string; recipient: string; pending: boolean }) {
  const api = useApi();
  const toast = useToast();
  return (
    <Button
      icon="send"
      loading={api.busy || pending}
      onClick={async () => {
        const result = await api.run(`/api/digest/${id}/send-now`);
        if (result.ok) toast.success("Test digest on its way", `To ${recipient}. It appears in the history once sent.`);
        else toast.error("Could not send a test digest", result.error);
      }}
    >
      {pending ? "Sending" : "Send one now"}
    </Button>
  );
}

/** Turns a digest on or off at once. */
export function DigestSwitch({ id, name, enabled, onlyHome }: { id: string; name: string; enabled: boolean; /** Emails waiting that no other digest would list. */ onlyHome: number }) {
  const api = useApi();
  const toast = useToast();
  const confirm = useConfirm();
  return (
    <Switch
      label={enabled ? "On" : "Off"}
      aria-label={`Send “${name}”`}
      checked={enabled}
      disabled={api.busy}
      onChange={async (event) => {
        const next = event.target.checked;
        if (!next && onlyHome > 0 && !(await confirm({ title: `Turn off “${name}”?`, message: `${onlyHome} saved ${onlyHome === 1 ? "email is" : "emails are"} waiting for it and no other digest lists ${onlyHome === 1 ? "it" : "them"}. They stay on the Digest screen, out of your inbox, until a digest takes them or you put them back.`, confirmLabel: "Turn off" }))) return;
        const result = await api.run<{ next: { runAt: string } | null }>(`/api/digest/${id}`, { method: "PATCH", body: { enabled: next } });
        if (!result.ok) toast.error("Could not change the digest", result.error);
        else toast.success(next ? `“${name}” is on` : `“${name}” is off`, result.data.next ? `Next one: ${new Date(result.data.next.runAt).toLocaleString()}` : undefined);
      }}
    />
  );
}

export function DeleteDigestButton({ id, name }: { id: string; name: string }) {
  const api = useApi();
  const toast = useToast();
  const confirm = useConfirm();
  const router = useRouter();
  return (
    <Button
      icon="trash"
      variant="danger"
      loading={api.busy}
      onClick={async () => {
        if (!(await confirm({ title: `Delete “${name}”?`, message: "It will not be sent again. Digests already sent stay in the history, and saved emails go to any other digest that takes them.", confirmLabel: "Delete digest", danger: true }))) return;
        const result = await api.run(`/api/digest/${id}`, { method: "DELETE", refresh: false });
        if (!result.ok) return void toast.error("Could not delete the digest", result.error);
        toast.success("Digest deleted");
        router.push("/digest");
        router.refresh();
      }}
    >
      Delete
    </Button>
  );
}

/** Names a new digest, creates it switched off, and opens its settings. */
export function NewDigestButton({ suggested }: { suggested: string }) {
  const api = useApi();
  const router = useRouter();
  const dialog = useDisclosure();
  const [name, setName] = useState(suggested);
  const create = async () => {
    const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
    const result = await api.run<{ id: string }>("/api/digest", { refresh: false, body: { name, enabled: false, sendTime: "08:00", weekdays: EVERY_DAY, timezone, sections: DIGEST_SECTIONS, sendWhenEmpty: false, ruleScope: "all", ruleIds: [] } });
    if (result.ok) router.push(`/digest/${result.data.id}/edit`);
  };
  return (
    <>
      <Button variant="primary" icon="plus" onClick={dialog.onOpen}>
        New digest
      </Button>
      <Dialog
        open={dialog.open}
        onClose={dialog.onClose}
        size="sm"
        title="New digest"
        description="It starts switched off. Next you choose its days, rules and sections."
        footer={
          <>
            <Button onClick={dialog.onClose}>Cancel</Button>
            <Button variant="primary" loading={api.busy} disabled={!name.trim()} onClick={create}>
              Create
            </Button>
          </>
        }
      >
        <form onSubmit={(event) => { event.preventDefault(); if (name.trim()) void create(); }}>
          <Field label="Name" error={api.error ?? undefined}>
            <Input value={name} maxLength={60} data-autofocus onChange={(event) => setName(event.target.value)} />
          </Field>
        </form>
      </Dialog>
    </>
  );
}

/** Undo "add to digest": the email goes back to the inbox. */
export function PutBackButton({ actionId, subject }: { actionId: string; subject: string }) {
  const api = useApi();
  const toast = useToast();
  return (
    <Button
      size="sm"
      icon="undo"
      loading={api.busy}
      aria-label={`Take “${subject}” out of the digest`}
      onClick={async () => {
        const result = await api.run(`/api/actions/${actionId}/undo`);
        if (result.ok) toast.success("Taking it out of the digest", "If it had left your inbox, it goes back there in a moment.");
        else toast.error("Could not undo", result.error);
      }}
    >
      Take out
    </Button>
  );
}
