"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { Button, Field, FormActions, Textarea, useApi, useConfirm, useToast, type ButtonSize, type ButtonVariant } from "@/components/ui";

/** A button that calls the API, then refreshes the page data. With `confirm`, it asks first. */
export function ApiButton(props: {
  url: string;
  body?: unknown;
  method?: "POST" | "PATCH" | "PUT" | "DELETE";
  variant?: ButtonVariant;
  size?: ButtonSize;
  /** The question to ask before running. */
  confirm?: string;
  /** Label of the confirming button. Defaults to the button's own text when that is plain text. */
  confirmLabel?: string;
  children: ReactNode;
}) {
  const api = useApi();
  const confirm = useConfirm();
  const toast = useToast();
  const danger = props.variant === "danger";
  return (
    <Button
      variant={props.variant}
      size={props.size ?? "sm"}
      loading={api.busy}
      onClick={async () => {
        if (props.confirm) {
          const confirmLabel = props.confirmLabel ?? (typeof props.children === "string" ? props.children : undefined);
          if (!(await confirm({ title: props.confirm, confirmLabel, danger }))) return;
        }
        const result = await api.run(props.url, { method: props.method, body: props.body });
        if (!result.ok) toast.error("That did not work", result.error);
      }}
    >
      {props.children}
    </Button>
  );
}

/** Re-fetch server data every few seconds so the worker's progress shows up. */
export function AutoRefresh({ seconds = 3 }: { seconds?: number }) {
  const router = useRouter();
  useEffect(() => {
    const timer = setInterval(() => router.refresh(), seconds * 1000);
    return () => clearInterval(timer);
  }, [router, seconds]);
  return null;
}

/** Approve or reject, optionally editing the text (never the recipient) first. */
export function ReviewControls({ actionId, body }: { actionId: string; body?: string }) {
  const api = useApi();
  const [text, setText] = useState(body ?? "");
  const [deciding, setDeciding] = useState<"approve" | "reject" | null>(null);
  const decide = async (decision: "approve" | "reject") => {
    setDeciding(decision);
    const edited = decision === "approve" && body !== undefined && text !== body ? { body: text } : undefined;
    await api.run(`/api/approvals/${actionId}`, { body: { decision, edited } });
    setDeciding(null);
  };
  return (
    <>
      {body !== undefined && (
        <Field label="Message text" hint="You can edit it before approving.">
          <Textarea value={text} onChange={(event) => setText(event.target.value)} />
        </Field>
      )}
      <FormActions error={api.error}>
        <Button variant="primary" icon="check" loading={deciding === "approve"} disabled={api.busy} onClick={() => decide("approve")}>
          Approve
        </Button>
        <Button variant="danger" loading={deciding === "reject"} disabled={api.busy} onClick={() => decide("reject")}>
          Reject
        </Button>
      </FormActions>
    </>
  );
}
