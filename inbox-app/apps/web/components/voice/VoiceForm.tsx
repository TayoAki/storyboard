"use client";

import { useState } from "react";
import { useSave } from "@/components/mail/useSave";
import { Button, Card, Field, LinkButton, RadioGroup, Row, Stack, Switch, Textarea } from "@/components/ui";
import { Examples } from "./Examples";
import type { Engine } from "./listen";
import { Trial } from "./Trial";
import { VOICE_CHANGED } from "./VoiceControl";

type Voice = { voiceOn: boolean; voiceEngine: Engine; voiceAloud: boolean; voiceWords: string[] };

/** How talking works for this person: on or off, who listens, and the words that are often misheard. */
export function VoiceForm({ start, ai }: { start: Voice; ai: boolean }) {
  const [voice, setVoice] = useState(start);
  const [words, setWords] = useState(start.voiceWords.join("\n"));
  const { save, busy, problem } = useSave();
  const change = async (patch: Partial<Voice>, done = "Saved") => {
    const before = voice;
    setVoice({ ...voice, ...patch });
    if (await save("/api/mail/preferences", { method: "PUT", body: patch }, { done })) window.dispatchEvent(new Event(VOICE_CHANGED));
    else setVoice(before);
  };
  const list = [...new Set(words.split("\n").map((word) => word.trim()).filter(Boolean))];
  return (
    <Stack gap={5}>
      <Card description={problem ? `Not saved: ${problem}` : undefined}>
        <Stack gap={4}>
          <Switch label="Talk to the app" hint="Hold the microphone button, or the key V on the mail screens, and speak. In a text box hold Ctrl, Shift and Space." checked={voice.voiceOn} disabled={busy} onChange={(event) => void change({ voiceOn: event.target.checked })} />
          {voice.voiceOn && <Switch label="Say aloud what was done" hint="After a spoken command. Reading your inbox to you always talks." checked={voice.voiceAloud} disabled={busy} onChange={(event) => void change({ voiceAloud: event.target.checked })} />}
        </Stack>
      </Card>
      {voice.voiceOn && (
        <>
          <Trial />
          <Card title="What you can say"><Examples /></Card>
          <Card title="Who listens">
            <RadioGroup label="Your voice is turned into words by" name="voiceEngine" value={voice.voiceEngine} onChange={(value) => void change({ voiceEngine: value as Engine })} options={[
              { value: "best", label: "The connected AI", hint: ai ? "The most accurate, also with names. The recording goes to the AI service and is not kept by this app." : "The most accurate. No AI is connected to this server yet, so until then your browser listens." },
              { value: "browser", label: "Your browser", hint: "Shows the words while you speak. Some browsers send the sound to their maker for this. Not in every browser." },
              { value: "device", label: "This computer only", hint: "No sound leaves your computer. A model of about 80 MB is fetched the first time; it is slower and less good with names." },
            ]} />
          </Card>
          <Card title="Names and words" description="People you write with are known already. Add what is still misheard, one on each line: companies, products, places.">
            <Stack gap={3}>
              <Field label="Words to listen for"><Textarea rows={5} value={words} onChange={(event) => setWords(event.target.value)} placeholder={"Northpeak\nTidewater Joinery"} /></Field>
              <Row><Button variant="primary" disabled={busy || list.join("\n") === voice.voiceWords.join("\n")} onClick={() => void change({ voiceWords: list }, "Your words are saved")}>Save the words</Button></Row>
            </Stack>
          </Card>
          <Card title="Hands-free" description="Talk with the assistant: it answers aloud and listens again. Or have your unread email read to you one at a time, and answer with archive, later, skip, or what to write back.">
            <Row>
              <LinkButton href="/assistant" icon="wave">Talk with the assistant</LinkButton>
              <LinkButton href="/mail/focus?aloud=1" icon="volume">Read my inbox</LinkButton>
            </Row>
          </Card>
        </>
      )}
    </Stack>
  );
}
