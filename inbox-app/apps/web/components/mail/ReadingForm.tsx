"use client";

import { useState } from "react";
import { Button, Card, EmptyState, Field, RadioGroup, Row, Select, Stack } from "@/components/ui";
import type { MailPrefs } from "./MailPrefs";
import { useMailRights } from "./Rights";
import { useSave } from "./useSave";

/** How mail is read. Each choice is saved as soon as it is made. */
export function ReadingForm({ preferences, languages, senders }: { preferences: MailPrefs; languages: string[]; senders: string[] }) {
  const [prefs, setPrefs] = useState(preferences);
  const { mailbox } = useMailRights();
  const { save, busy, problem } = useSave();
  const change = async (patch: Partial<MailPrefs>) => {
    const before = prefs;
    setPrefs({ ...prefs, ...patch });
    if (!(await save("/api/mail/preferences", { method: "PUT", body: patch }, { done: "Saved" }))) setPrefs(before);
  };
  return (
    <Stack gap={5}>
      <Card title="Reading an email" description={problem ? `Not saved: ${problem}` : undefined}>
        <Stack gap={5}>
          <RadioGroup label="Show emails as" name="bodyFormat" value={prefs.bodyFormat} onChange={(value) => void change({ bodyFormat: value as MailPrefs["bodyFormat"] })} options={[
            { value: "plain", label: "Plain text", hint: "The safest: nothing in the email can look like part of this app." },
            { value: "formatted", label: "Formatted", hint: "With colours, tables and headings. Scripts, forms and trackers are taken out, and it is shown in a closed-off frame. You can switch for each email." },
          ]} />
          <RadioGroup label="Outside pictures in formatted emails" name="pictures" value={prefs.pictures} onChange={(value) => void change({ pictures: value as MailPrefs["pictures"] })} options={[
            { value: "ask", label: "Ask each time", hint: "Except for senders you chose below. The app fetches them for you, so the sender does not see your device or address." },
            { value: "never", label: "Never show them" },
          ]} />
          <RadioGroup label="Text size" name="textSize" inline value={String(prefs.textSize)} onChange={(value) => void change({ textSize: Number(value) as MailPrefs["textSize"] })} options={[{ value: "100", label: "Normal" }, { value: "115", label: "Larger" }, { value: "130", label: "Largest" }]} />
          <Field label="Translate emails to"><Select value={prefs.translateTo} disabled={busy} onChange={(event) => void change({ translateTo: event.target.value })} options={languages.map((name) => ({ value: name, label: name }))} /></Field>
        </Stack>
      </Card>
      <Card title="Working through the list">
        <Stack gap={5}>
          <RadioGroup label="Mark an email read" name="markRead" value={prefs.markRead} onChange={(value) => void change({ markRead: value as MailPrefs["markRead"] })} options={[{ value: "opened", label: "When I open it" }, { value: "by_hand", label: "Only when I say so" }]} />
          <RadioGroup label="Newsletters and notifications in the inbox" name="oneRow" value={prefs.oneRow ? "one" : "each"} onChange={(value) => void change({ oneRow: value === "one" })} options={[{ value: "one", label: "As one row", hint: "Open it to see them, or archive them all at once. Starred mail and sign-in codes stay on their own." }, { value: "each", label: "Each on its own" }]} />
          <RadioGroup label="After archiving or snoozing the open conversation" name="afterDone" value={prefs.afterDone} onChange={(value) => void change({ afterDone: value as MailPrefs["afterDone"] })} options={[{ value: "list", label: "Go back to the list" }, { value: "next", label: "Open the next one" }]} />
        </Stack>
      </Card>
      <Card flush={senders.length > 0} title="Senders whose pictures are always shown" description="Only for emails that are proven to come from them. For everybody in this mailbox.">
        {senders.length === 0 ? <EmptyState compact icon="eye" title="Nobody yet" description="Choose “Always from this sender” above a formatted email to add one." /> : (
          <ul className="mail-results">
            {senders.map((email) => (
              <li key={email}><span style={{ flex: 1, minWidth: 0, overflowWrap: "anywhere" }}>{email}</span>{mailbox && <Row><Button size="sm" disabled={busy} onClick={() => void save("/api/mail/picture-senders", { method: "PUT", body: { email, show: false } }, { done: `You will be asked about ${email} again` })}>Remove</Button></Row>}</li>
            ))}
          </ul>
        )}
      </Card>
    </Stack>
  );
}
