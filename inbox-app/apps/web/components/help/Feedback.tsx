"use client";

import { useState } from "react";
import { Button, Row } from "@/components/ui";

type Answer = "yes" | "no" | "unanswered" | "unclear" | "wrong";
const REASONS: { answer: Answer; label: string }[] = [
  { answer: "unanswered", label: "It did not answer my question" },
  { answer: "unclear", label: "It was hard to follow" },
  { answer: "wrong", label: "My screen looks different" },
];

/** "Was this helpful?" Sends one word and the article's name, nothing about the reader. */
export function Feedback({ article }: { article: string }) {
  const [step, setStep] = useState<"ask" | "why" | "thanks">("ask");
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  async function send(answer: Answer, next: "why" | "thanks") {
    setBusy(true);
    setFailed(false);
    const ok = await fetch("/api/help/feedback", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ article, answer }) }).then((response) => response.ok, () => false);
    setBusy(false);
    if (ok) setStep(next);
    else setFailed(true);
  }

  return (
    <section className="site-feedback" style={{ marginTop: "var(--s-7)", paddingTop: "var(--s-4)", borderTop: "1px solid var(--line)" }} aria-labelledby="helpful">
      <h2 id="helpful" className="site-h3">{step === "thanks" ? "Thank you" : step === "why" ? "What was wrong with it?" : "Was this helpful?"}</h2>
      <div aria-live="polite" style={{ marginTop: "var(--s-3)" }}>
        {step === "ask" && (
          <Row gap={2}>
            <Button disabled={busy} onClick={() => send("yes", "thanks")}>Yes</Button>
            <Button disabled={busy} onClick={() => send("no", "why")}>No</Button>
          </Row>
        )}
        {step === "why" && (
          <Row gap={2}>
            {REASONS.map((reason) => <Button key={reason.answer} disabled={busy} onClick={() => send(reason.answer, "thanks")}>{reason.label}</Button>)}
          </Row>
        )}
        {step === "thanks" && <p className="site-small">Your answer was counted. Nothing about you was stored.</p>}
        {failed && <p className="site-small" role="alert">Your answer could not be saved. Please try again.</p>}
      </div>
    </section>
  );
}
