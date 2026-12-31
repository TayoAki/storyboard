"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";

async function post(url: string, body?: unknown, method = "POST"): Promise<string | null> {
  const response = await fetch(url, { method, headers: { "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  if (response.ok) return null;
  return (await response.json().catch(() => ({}))).error ?? `Request failed (${response.status})`;
}

/** A button that calls the API, then refreshes the page data. */
export function ApiButton(props: { url: string; body?: unknown; method?: string; className?: string; confirm?: string; children: ReactNode }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <>
      <button
        className={props.className}
        disabled={busy}
        onClick={async () => {
          if (props.confirm && !window.confirm(props.confirm)) return;
          setBusy(true);
          setError(await post(props.url, props.body, props.method));
          setBusy(false);
          router.refresh();
        }}
      >
        {props.children}
      </button>
      {error && <span className="error">{error}</span>}
    </>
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
  const router = useRouter();
  const [text, setText] = useState(body ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const decide = async (decision: "approve" | "reject") => {
    setBusy(true);
    const edited = decision === "approve" && body !== undefined && text !== body ? { body: text } : undefined;
    setError(await post(`/api/approvals/${actionId}`, { decision, edited }));
    setBusy(false);
    router.refresh();
  };
  return (
    <div style={{ marginTop: 10 }}>
      {body !== undefined && (
        <label>
          Message text (you can edit it before approving)
          <textarea value={text} onChange={(event) => setText(event.target.value)} />
        </label>
      )}
      <div className="buttons" style={{ marginTop: 8 }}>
        <button className="primary" disabled={busy} onClick={() => decide("approve")}>Approve</button>
        <button className="danger" disabled={busy} onClick={() => decide("reject")}>Reject</button>
        {error && <span className="error">{error}</span>}
      </div>
    </div>
  );
}
