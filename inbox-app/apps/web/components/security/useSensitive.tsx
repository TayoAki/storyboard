"use client";

import { useRouter } from "next/navigation";
import { useRef, useState, type FormEvent, type ReactNode } from "react";
import { Alert, apiRequest, Button, Dialog, Field, Input, Stack } from "@/components/ui";

export type SensitiveResult<T> = { ok: true; data: T } | { ok: false; error: string; /** The person closed the question. Nothing to report as an error. */ cancelled?: boolean; body?: any };
type Options = { method?: "GET" | "POST" | "PUT" | "DELETE"; body?: unknown; /** Read the answer as text (a file). */ text?: boolean; refresh?: boolean };

/** Ends this session and comes back to the same page after a new sign-in. */
export async function signInAgain(): Promise<void> {
  const here = `${window.location.pathname}${window.location.search}`;
  await apiRequest("/api/auth/signout");
  window.location.assign(`/login?next=${encodeURIComponent(here)}`);
}

/**
 * For actions the server only does shortly after the person proved who they
 * are. `run` sends the request; when the server asks for a confirmation it
 * opens the question and sends the same request again afterwards. Render
 * `dialog` somewhere in the component.
 */
export function useSensitive(): { run: <T = any>(url: string, options?: Options) => Promise<SensitiveResult<T>>; busy: boolean; dialog: ReactNode } {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState<"code" | "sign_in" | null>(null);
  const answer = useRef<((confirmed: boolean) => void) | null>(null);

  const settle = (confirmed: boolean) => {
    setAsking(null);
    answer.current?.(confirmed);
    answer.current = null;
  };

  async function send<T>(url: string, options: Options): Promise<SensitiveResult<T>> {
    try {
      const response = await fetch(url, { method: options.method ?? "POST", cache: "no-store", ...(options.body !== undefined ? { headers: { "content-type": "application/json" }, body: JSON.stringify(options.body) } : {}) });
      if (response.ok) return { ok: true, data: (options.text ? await response.text() : await response.json()) as T };
      const body = await response.json().catch(() => null);
      return { ok: false, error: body?.error ?? `Request failed (${response.status})`, body };
    } catch {
      return { ok: false, error: "Could not reach the server. Check your connection and try again." };
    }
  }

  async function run<T>(url: string, options: Options = {}): Promise<SensitiveResult<T>> {
    setBusy(true);
    try {
      let result = await send<T>(url, options);
      if (!result.ok && result.body?.confirm) {
        const confirmed = await new Promise<boolean>((resolve) => { answer.current = resolve; setAsking((result as { body: any }).body.confirm); });
        if (!confirmed) return { ok: false, error: "Nothing was changed.", cancelled: true };
        result = await send<T>(url, options);
      }
      if (options.refresh !== false) router.refresh();
      return result;
    } finally {
      setBusy(false);
    }
  }
  return { run, busy, dialog: <ConfirmItIsYou asking={asking} onDone={settle} /> };
}

function ConfirmItIsYou({ asking, onDone }: { asking: "code" | "sign_in" | null; onDone: (confirmed: boolean) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const close = () => { setError(null); onDone(false); };

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    const result = await apiRequest("/api/security/confirm", { body: { code: String(new FormData(event.currentTarget).get("code") ?? "") } });
    setBusy(false);
    setError(result.error);
    if (result.ok) onDone(true);
  }

  if (asking === "sign_in") {
    return (
      <Dialog open onClose={close} title="Sign in again first" description="This needs a sign-in from the last ten minutes. You come back to this page; what you typed here has to be entered again."
        footer={<><Button onClick={close}>Cancel</Button><Button variant="primary" loading={busy} onClick={() => { setBusy(true); void signInAgain(); }}>Sign in again</Button></>}>
        <Alert tone="info">With two-step sign-in on, a code from your phone would do instead.</Alert>
      </Dialog>
    );
  }
  return (
    <Dialog open={asking === "code"} onClose={close} title="Confirm that it is you" description="Enter the code your authenticator app shows now. It counts for ten minutes."
      footer={<><Button onClick={close}>Cancel</Button><Button variant="primary" type="submit" form="confirm-code" loading={busy}>Confirm</Button></>}>
      <form id="confirm-code" onSubmit={submit} noValidate>
        <Stack gap={3}>
          <Field label="Code" hint="A recovery code works too, once." error={error}><Input name="code" autoComplete="one-time-code" autoCapitalize="none" spellCheck={false} data-autofocus required /></Field>
        </Stack>
      </form>
    </Dialog>
  );
}
