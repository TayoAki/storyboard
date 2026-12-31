"use client";

import { REASON_MAX } from "@app/core";
import { useState, type ReactNode } from "react";
import { Button, Dialog, Field, FormActions, Input, Stack, Textarea, useApi, useToast, type ButtonSize, type ButtonVariant } from "@/components/ui";

/** A button for something that is written down: it asks why, then does it. The server refuses without a reason too. */
export function ReasonButton(props: {
  url: string; method?: "POST" | "PUT" | "DELETE"; body?: Record<string, unknown>;
  title: string; description?: ReactNode; confirm: string; done: string; already?: string;
  /** One more line to fill in, sent under `name`. */
  extra?: { name: string; label: string; hint: string; value: string; max: number };
  variant?: ButtonVariant; size?: ButtonSize; disabled?: boolean; children: ReactNode;
}) {
  const api = useApi();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [extra, setExtra] = useState(props.extra?.value ?? "");
  const close = () => { setOpen(false); api.clearError(); };
  return (
    <>
      <Button variant={props.variant} size={props.size} disabled={props.disabled} onClick={() => setOpen(true)}>{props.children}</Button>
      <Dialog open={open} onClose={close} title={props.title} description={props.description}>
        <form
          onSubmit={async (event) => {
            event.preventDefault();
            const result = await api.run<{ already?: boolean }>(props.url, { method: props.method, body: { ...props.body, reason, ...(props.extra ? { [props.extra.name]: extra } : {}) } });
            if (!result.ok) return;
            toast.success(result.data.already ? (props.already ?? "Nothing to do: it was already so.") : props.done);
            setReason("");
            close();
          }}
        >
          <Stack gap={4}>
            {props.extra && <Field label={props.extra.label} hint={props.extra.hint} required><Input value={extra} maxLength={props.extra.max} onChange={(event) => setExtra(event.target.value)} /></Field>}
            <Field label="Why" hint="Goes in the admin log. The customer does not see it." required><Textarea rows={2} maxLength={REASON_MAX} value={reason} onChange={(event) => setReason(event.target.value)} data-autofocus /></Field>
            <FormActions error={api.error}>
              <Button type="submit" variant={props.variant === "danger" ? "danger" : "primary"} loading={api.busy}>{props.confirm}</Button>
              <Button onClick={close}>Cancel</Button>
            </FormActions>
          </Stack>
        </form>
      </Dialog>
    </>
  );
}

/** Stands in for a customer's page until the operator says why they want to see it. */
export function ReasonGate({ kind, id, minutes }: { kind: "mailbox" | "person"; id: string; minutes: number }) {
  const api = useApi();
  const [reason, setReason] = useState("");
  return (
    <form onSubmit={(event) => { event.preventDefault(); void api.run("/api/admin/views", { body: { kind, id, reason } }); }}>
      <Stack gap={4}>
        <Field label={`Why do you need to look at this ${kind}?`} hint={`For example a support request. It goes in the admin log with your name, and opens this page for ${minutes} minutes.`} required>
          <Textarea rows={2} maxLength={REASON_MAX} value={reason} onChange={(event) => setReason(event.target.value)} />
        </Field>
        <FormActions error={api.error}><Button type="submit" variant="primary" loading={api.busy}>Open</Button></FormActions>
      </Stack>
    </form>
  );
}
