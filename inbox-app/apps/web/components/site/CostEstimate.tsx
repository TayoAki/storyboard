"use client";

import { useState } from "react";
import { Field, Input, NumberInput, Stack } from "@/components/ui";
import { Demo } from "./demos/Demo";

/** Average tokens per call in our own test (packages/evals/results), rounded. Checked by test/site-truth.test.ts. */
export const TOKENS = { sort: { in: 794, out: 36 }, reply: { in: 344, out: 29 }, draft: { in: 314, out: 44 } };
const DAYS = 30;
const number = (text: string, max: number) => Math.min(max, Math.max(0, Number(text.replace(",", ".")) || 0));

/** What the AI might use in a month. The visitor enters the price: none is assumed. */
export function CostEstimate() {
  const [people, setPeople] = useState("30");
  const [other, setOther] = useState("50");
  const [drafts, setDrafts] = useState("5");
  const [priceIn, setPriceIn] = useState("");
  const [priceOut, setPriceOut] = useState("");
  const direct = number(people, 10_000);
  const total = direct + number(other, 10_000);
  const use = (side: "in" | "out") => DAYS * (total * TOKENS.sort[side] + direct * TOKENS.reply[side] + number(drafts, 10_000) * TOKENS.draft[side]);
  const priced = priceIn.trim() !== "" && priceOut.trim() !== "";
  const cost = (use("in") * number(priceIn, 100_000) + use("out") * number(priceOut, 100_000)) / 1_000_000;
  const words = (value: number) => Math.round(value).toLocaleString("en-US");
  return (
    <Demo label="Estimate the AI use" note="A rough upper figure: it assumes the AI looks at every email. Token counts are averages from our own test, where emails were short.">
      <div className="site-demo-cols">
        <Stack gap={4}>
          <Field label="Emails from people, each day"><NumberInput min={0} max={10000} value={people} onChange={(event) => setPeople(event.target.value)} /></Field>
          <Field label="Other emails, each day" hint="Newsletters, receipts, alerts."><NumberInput min={0} max={10000} value={other} onChange={(event) => setOther(event.target.value)} /></Field>
          <Field label="Reply drafts, each day"><NumberInput min={0} max={10000} value={drafts} onChange={(event) => setDrafts(event.target.value)} /></Field>
        </Stack>
        <Stack gap={4}>
          <Field label="Your price for 1 million tokens in" optional hint="From your AI service’s price list."><Input inputMode="decimal" value={priceIn} onChange={(event) => setPriceIn(event.target.value)} /></Field>
          <Field label="Your price for 1 million tokens out" optional><Input inputMode="decimal" value={priceOut} onChange={(event) => setPriceOut(event.target.value)} /></Field>
          <div aria-live="polite">
            <p><strong style={{ fontSize: "1.5rem", letterSpacing: "-0.02em" }}>{words(use("in"))}</strong> tokens in and <strong>{words(use("out"))}</strong> out, a month</p>
            <p className="ui-muted">{priced ? `About ${cost.toFixed(2)} a month, in the currency of your prices.` : "Enter both prices to see a cost. We do not guess them."}</p>
          </div>
        </Stack>
      </div>
    </Demo>
  );
}
