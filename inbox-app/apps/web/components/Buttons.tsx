"use client";

import { useRouter } from "next/navigation";
import { useEffect, type ReactNode } from "react";
import { Button, useApi, useConfirm, useToast, type ButtonSize, type ButtonVariant } from "@/components/ui";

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

/** Re-fetch server data every few seconds so the worker's progress shows up. Pauses while the tab is in the background. */
export function AutoRefresh({ seconds = 3 }: { seconds?: number }) {
  const router = useRouter();
  useEffect(() => {
    const tick = () => document.visibilityState === "visible" && router.refresh();
    const timer = setInterval(tick, seconds * 1000);
    document.addEventListener("visibilitychange", tick);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [router, seconds]);
  return null;
}
