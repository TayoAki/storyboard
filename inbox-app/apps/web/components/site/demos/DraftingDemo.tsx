"use client";

import { useState } from "react";
import { EXAMPLE_EMAIL, exampleDraft, type Formality, type ReplyLength } from "@app/core";
import { Field, Input, SegmentedControl, Stack } from "@/components/ui";
import { Demo } from "./Demo";

/** The writing profile's own preview: fixed sentences, no AI. */
export function DraftingDemo() {
  const [formality, setFormality] = useState<Formality>("neutral");
  const [length, setLength] = useState<ReplyLength>("medium");
  const [name, setName] = useState("Mara Quill");
  const [greeting, setGreeting] = useState("");
  const draft = exampleDraft({ formality, length, yourName: name, company: "Tiller Studio", greeting, signOff: null, signature: null });
  return (
    <Demo label="How your choices change a reply" note="This is the preview from the app’s Writing profile. It uses fixed sentences, not AI, so it shows style only.">
      <div className="site-demo-cols">
        <Stack gap={4}>
          <div>
            <p className="ui-muted">The email, from {EXAMPLE_EMAIL.fromName}</p>
            <p className="site-paper" style={{ marginTop: "var(--s-2)" }}>{EXAMPLE_EMAIL.body}</p>
          </div>
          <SegmentedControl<Formality> label="Formal or relaxed" value={formality} onChange={setFormality} options={[{ value: "formal", label: "Formal" }, { value: "neutral", label: "In between" }, { value: "relaxed", label: "Relaxed" }]} />
          <SegmentedControl<ReplyLength> label="Short or detailed" value={length} onChange={setLength} options={[{ value: "short", label: "Short" }, { value: "medium", label: "Medium" }, { value: "detailed", label: "Detailed" }]} />
          <Field label="How you start an email" hint="Empty lets the tone decide."><Input value={greeting} maxLength={40} onChange={(event) => setGreeting(event.target.value)} /></Field>
          <Field label="What you call yourself"><Input value={name} maxLength={60} onChange={(event) => setName(event.target.value)} /></Field>
        </Stack>
        <div>
          <p className="ui-muted">A reply with your choices</p>
          <p className="site-paper" style={{ marginTop: "var(--s-2)", fontSize: 15 }} aria-live="polite">{draft.text}</p>
        </div>
      </div>
    </Demo>
  );
}
