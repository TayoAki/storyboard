"use client";

import { useEffect, useRef, useState } from "react";
import { Button, Icon, Spinner, apiRequest } from "@/components/ui";

type Step = { id: string; n: number; type: string; label: string; question: string | null; status: string; note: string | null; url: string | null; title: string | null; picture: boolean };
type Run = { id: string; goal: string; status: string; found: boolean | null; answer: string | null; error: string | null };
const GOING = ["queued", "preparing", "working", "needs_ok"];
const MARK: Record<string, "check" | "x-circle" | "alert"> = { done: "check", declined: "x-circle", refused: "x-circle", failed: "alert" };
const host = (url: string | null) => {
  try {
    return url ? new URL(url).host : "";
  } catch {
    return "";
  }
};

/** The AI's web browser while it works: the page it sees, what it did, and its questions. Nothing on the page can be pressed from here. */
export function BrowserView({ id, goal, onEnd }: { id: string; goal: string; onEnd: (text: string) => void }) {
  const [state, setState] = useState<{ run: Run; steps: Step[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [ask, setAsk] = useState(0);
  const end = useRef(onEnd);
  end.current = onEnd;
  const told = useRef(false);

  useEffect(() => {
    let gone = false;
    let timer: ReturnType<typeof setTimeout>;
    const look = async () => {
      const result = await apiRequest<{ run: Run; steps: Step[] }>(`/api/browser/runs/${encodeURIComponent(id)}`, { method: "GET" });
      if (gone) return;
      if (!result.ok) setError(result.error);
      else {
        setError(null);
        setState(result.data);
        const { run, steps } = result.data;
        if (!GOING.includes(run.status)) {
          if (!told.current) {
            told.current = true;
            const pages = [...new Set(steps.map((step) => step.url).filter(Boolean))].slice(-4).join(", ");
            end.current(run.status === "done" ? `${run.found ? "Found" : "Not found"}: ${run.answer}${pages ? ` Pages: ${pages}` : ""}` : run.status === "stopped" ? "The person stopped the browser." : `The browser failed: ${run.error}`);
          }
          return;
        }
      }
      timer = setTimeout(look, 1200);
    };
    void look();
    return () => {
      gone = true;
      clearTimeout(timer);
    };
  }, [id, ask]);

  const run = state?.run;
  const steps = state?.steps ?? [];
  const going = !run || GOING.includes(run.status);
  const waiting = steps.find((step) => step.status === "waiting");
  const shown = steps.findLast((step) => step.picture);
  const now = steps.at(-1);

  const act = async (url: string, options: { method?: "POST" | "DELETE"; body?: unknown }) => {
    setBusy(true);
    const result = await apiRequest(url, options);
    setBusy(false);
    setError(result.ok ? null : result.error);
    setAsk((count) => count + 1);
  };

  return (
    <section className="companion-card companion-browser" aria-label="The AI’s browser">
      <header>
        <Icon name="external" size={16} />
        <strong>{going ? (run?.status === "needs_ok" ? "It needs your answer" : run?.status === "working" ? "Looking on the web" : "Opening a browser") : run.status === "done" ? (run.found ? "Found" : "Not found") : run.status === "stopped" ? "Stopped" : "It did not work"}</strong>
        {going && !waiting && <Spinner size="sm" label="Working" />}
      </header>
      <div className="companion-card-body">
        <p className="ui-muted">{goal}</p>
        {shown && (
          <figure>
            <figcaption>{host(shown.url)}</figcaption>
            {/* A plain picture on purpose: it comes from our own address, is private, and must not be resized and kept by an image service. */}
            <img src={`/api/browser/steps/${encodeURIComponent(shown.id)}`} alt={`The page ${shown.title || host(shown.url)}`} />
          </figure>
        )}
        {run?.status === "done" && <p className="companion-answer">{run.answer}</p>}
        {run?.status === "failed" && <p className="companion-error" role="alert">{run.error}</p>}
        {waiting && <p className="companion-ask" role="alert">{waiting.question}</p>}
        {steps.length > 0 && (
          <details open={going || undefined}>
            <summary>{steps.length === 1 ? "1 step" : `${steps.length} steps`}{going && now ? `: ${now.label}` : ""}</summary>
            <ol>{steps.map((step) => <li key={step.id} data-status={step.status}><Icon name={MARK[step.status] ?? "clock"} size={14} /><span>{step.label}{step.note && <small>{step.note}</small>}</span></li>)}</ol>
          </details>
        )}
        {error && <p className="companion-error" role="alert">{error}</p>}
      </div>
      {going && (
        <footer>
          {waiting && <Button size="sm" variant="primary" disabled={busy} onClick={() => act(`/api/browser/steps/${waiting.id}`, { body: { allow: true } })}>Yes, do it</Button>}
          {waiting && <Button size="sm" disabled={busy} onClick={() => act(`/api/browser/steps/${waiting.id}`, { body: { allow: false } })}>No</Button>}
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => act(`/api/browser/runs/${id}`, { method: "DELETE" })}>Stop</Button>
        </footer>
      )}
    </section>
  );
}
