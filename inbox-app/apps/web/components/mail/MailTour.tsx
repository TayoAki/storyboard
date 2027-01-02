"use client";

import { useEffect, useState, type ReactNode } from "react";
import { Button, IconButton, Kbd, LinkButton } from "@/components/ui";

const DONE = "mail-tour";
type Step = { title: string; text: string; body: ReactNode; /** Shown on a phone too. */ tab?: true };

/** The first visit to the mail screen: a small card in the corner, one choice or tip at a time. It never covers the list, and can be closed for good. */
export function MailTour({ split, onLayout, hasTabs }: { split: boolean; onLayout: (split: boolean) => void; hasTabs: boolean }) {
  const [at, setAt] = useState<number | null>(null);
  const [phone, setPhone] = useState(false);
  useEffect(() => {
    setPhone(matchMedia("(max-width: 899px)").matches);
    if (!localStorage.getItem(DONE)) setAt(0);
  }, []);
  if (at === null) return null;
  const finish = () => {
    localStorage.setItem(DONE, "1");
    setAt(null);
  };
  const keys = (list: [string, string][]) => <ul className="mail-tour-keys">{list.map(([key, text]) => <li key={text}><Kbd>{key}</Kbd> {text}</li>)}</ul>;
  const steps: Step[] = [
    {
      title: "How do you like to read?", text: "You can switch at any time with Shift V.",
      body: (
        <div className="mail-tour-choices" role="group" aria-label="Layout">
          {([["List", false], ["Split", true]] as const).map(([name, value]) => (
            <button key={name} type="button" aria-pressed={split === value} onClick={() => onLayout(value)}>
              <span className="mail-tour-picture" data-split={value || undefined} aria-hidden="true"><i /><i /></span>{name}
            </button>
          ))}
        </div>
      ),
    },
    { tab: true, title: hasTabs ? "Your inbox is split into tabs" : "Split your inbox into tabs", text: `Give receipts, newsletters or your team a tab of their own.${phone ? "" : " Tab moves to the next one."}`, body: <LinkButton size="sm" icon="plus" href="/mail/tabs" onClick={finish}>{hasTabs ? "Change the tabs" : "Add a tab"}</LinkButton> },
    { title: "Fly through it", text: "Each email takes one key.", body: keys([["J", "next"], ["E", "archive"], ["H", "snooze"], ["R", "reply"], ["Z", "undo"], ["?", "all of them"]]) },
    { tab: true, title: "Ask the assistant", text: "It sits beside your mail. Have it find, sort or write something; it suggests and you decide.", body: phone ? null : keys([["Ctrl J", "open or close it"]]) },
  ];
  // A phone has one layout and no keys.
  const shown = phone ? steps.filter((step) => step.tab) : steps;
  const step = shown[at]!;
  const last = at === shown.length - 1;
  return (
    <section className="mail-tour" aria-label="Getting to know your inbox">
      <header><span className="ui-muted">{at + 1} of {shown.length}</span><IconButton size="sm" icon="close" label="Close the tour" onClick={finish} /></header>
      <h2>{step.title}</h2>
      <p>{step.text}</p>
      {step.body}
      <footer>
        {at > 0 && <Button size="sm" variant="ghost" onClick={() => setAt(at - 1)}>Back</Button>}
        <Button size="sm" variant="primary" onClick={() => (last ? finish() : setAt(at + 1))}>{last ? "Done" : "Next"}</Button>
      </footer>
    </section>
  );
}
