"use client";

import { useState } from "react";
import { coldExclusion, type ColdFacts } from "@app/core";
import { Badge, Checkbox, Stack } from "@/components/ui";
import { Demo } from "./Demo";
import { email, nameOf, YOU } from "./samples";

const PITCH = email({ from: "tom@pipelineboost.example", name: "Tom Avery", subject: "Quick question about your pipeline", body: "I help companies like yours book more calls. Do you have 15 minutes?" });

/** What settles an email before any AI is asked: the app's own list of facts. */
export function ColdEmailDemo() {
  const [written, setWritten] = useState(false);
  const [kept, setKept] = useState(false);
  const [list, setList] = useState(false);
  const [colleague, setColleague] = useState(false);
  const facts: ColdFacts = { ownerEmail: YOU, allowed: false, kept, category: null, writtenTo: written ? PITCH.from.email : null, automatedAddress: false };
  const message = { ...PITCH, from: colleague ? { name: "Tom Avery", email: "tom@yourcompany.test" } : PITCH.from, headers: list ? { listId: "news.pipelineboost.example" } : {} };
  const known = coldExclusion(message, facts);
  return (
    <Demo label="Is this a cold email?" note="Tick what is true about the sender. The first answer comes from facts, using the app’s own checks.">
      <div className="site-demo-cols">
        <Stack gap={4}>
          <div>
            <p className="site-subject">{message.subject}</p>
            <p className="ui-muted">{nameOf(message)}, {message.from.email}</p>
            <p className="site-paper" style={{ marginTop: "var(--s-2)" }}>{message.bodyText}</p>
          </div>
          <Stack gap={2}>
            <Checkbox label="You have written to Tom before" checked={written} onChange={(event) => setWritten(event.target.checked)} />
            <Checkbox label="You chose to keep this sender" checked={kept} onChange={(event) => setKept(event.target.checked)} />
            <Checkbox label="It is a mailing list" checked={list} onChange={(event) => setList(event.target.checked)} />
            <Checkbox label="Tom works at your company" checked={colleague} onChange={(event) => setColleague(event.target.checked)} />
          </Stack>
        </Stack>
        <Stack gap={3} aria-live="polite">
          <div><Badge tone={known ? "good" : "info"} icon={known ? "check" : "zap"}>{known ? "Never judged" : "The AI is asked"}</Badge></div>
          <p style={{ fontSize: "1.2rem", lineHeight: 1.4 }}>{known ? `${known.reason}.` : "Nothing you have done says you know this person, so the AI reads the email and gives its opinion."}</p>
          <p className="ui-muted">{known ? "The email is left alone, and no AI is used." : "If it says cold, the app does what you chose: label it, label and archive it, or ask you each time. You can press “Not cold” to put it back and never judge this sender again."}</p>
        </Stack>
      </div>
    </Demo>
  );
}
