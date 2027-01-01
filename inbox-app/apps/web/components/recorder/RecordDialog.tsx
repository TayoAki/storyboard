"use client";

import { useEffect, useRef, useState } from "react";
import { Alert, Button, Checkbox, Dialog, Field, FormActions, Input, LinkButton, RadioGroup, Row, Select, Stack, useToast } from "@/components/ui";
import { loadVoiceInfo } from "@/components/voice/session";
import { begin, beginFile, listensHere, type RecordedSource } from "./recorder";
import { canHearCalls } from "./sound";

const LANGUAGES: [string, string][] = [["en", "English"], ["de", "German"], ["fr", "French"], ["es", "Spanish"], ["it", "Italian"], ["pt", "Portuguese"], ["nl", "Dutch"], ["pl", "Polish"], ["sv", "Swedish"], ["da", "Danish"], ["cs", "Czech"], ["tr", "Turkish"], ["uk", "Ukrainian"], ["ru", "Russian"], ["ar", "Arabic"], ["hi", "Hindi"], ["ja", "Japanese"], ["ko", "Korean"], ["zh", "Chinese"]];
const ASK = "Is it all right if I record this, so that I can send round the notes?";
const mineOf = () => { const short = (typeof navigator === "undefined" ? "en" : navigator.language).slice(0, 2).toLowerCase(); return LANGUAGES.some(([code]) => code === short) ? short : "en"; };

export type RecordMeeting = { ref?: string; title: string; link: { url: string; name: string } | null };
/** Everything to settle before a recording: where the sound comes from, and that everyone knows. */
export function RecordDialog({ meeting, source: first, onClose }: { meeting: RecordMeeting; source?: RecordedSource; onClose: () => void }) {
  const toast = useToast();
  const calls = canHearCalls();
  const [source, setSource] = useState<RecordedSource>(first ?? (calls ? "call" : "room"));
  const [title, setTitle] = useState(meeting.title);
  const [language, setLanguage] = useState(mineOf);
  const [told, setTold] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [here, setHere] = useState(listensHere());
  const picker = useRef<HTMLInputElement>(null);
  useEffect(() => { void loadVoiceInfo().then(() => setHere(listensHere())); }, []);
  const start = async () => {
    setError(null);
    setBusy(true);
    try {
      const input = { ...(meeting.ref ? { ref: meeting.ref } : {}), title: title.trim(), language };
      if (source === "file") await beginFile({ ...input, file: file! });
      else {
        await begin({ ...input, source });
        toast.success("Recording", "You can go on using the app. Press Finish at the bottom when the meeting is over.");
      }
      onClose();
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "It could not be started.");
      setBusy(false);
    }
  };
  return (
    <Dialog open onClose={onClose} title={source === "file" ? "Write down a recording" : "Record this meeting"}>
      <form onSubmit={(event) => { event.preventDefault(); void start(); }}>
        <Stack gap={4}>
          {!meeting.ref && <Field label="What is it about" required><Input value={title} maxLength={200} onChange={(event) => setTitle(event.target.value)} placeholder="Call with the joiner" data-autofocus /></Field>}
          <RadioGroup label="Where is the talking" name="record-source" value={source} onChange={(value) => { setSource(value as RecordedSource); setError(null); }} options={[
            { value: "call", label: "In an online call on this computer", hint: calls ? "You and the other side are kept apart." : "This browser cannot hear a call. Use Chrome or Edge on a computer, or put the call on the loudspeaker and choose the next one.", disabled: !calls },
            { value: "room", label: "In the same room", hint: "One microphone for everybody. Put this device in the middle." },
            { value: "file", label: "In a recording I already have", hint: "An MP3, M4A, WAV or MP4 file of up to 4 hours." },
          ]} />
          {source === "call" && (
            <ol className="rec-steps">
              <li>Join the call as always, in another tab. {meeting.link && <LinkButton size="sm" href={meeting.link.url} target="_blank" rel="noreferrer">Open {meeting.link.name}</LinkButton>}</li>
              <li>Press Start. The browser asks what to share: choose <strong>the tab of the call</strong> and switch on <strong>“Also share tab audio”</strong>. Only the sound is used, and nobody in the call sees your screen.</li>
              <li>Is the call in an app and not in a tab? Choose the whole screen with its sound instead.</li>
            </ol>
          )}
          {source === "file" && <Row gap={3}><input ref={picker} type="file" accept="audio/*,video/mp4,video/webm,.m4a,.mp3,.wav" hidden onChange={(event) => setFile(event.target.files?.[0] ?? null)} /><Button icon="upload" onClick={() => picker.current?.click()}>Choose a file</Button><span className="ui-muted">{file ? file.name : "Nothing chosen yet"}</span></Row>}
          <Field label="Language spoken"><Select value={language} onChange={(event) => setLanguage(event.target.value)} options={LANGUAGES.map(([value, label]) => ({ value, label }))} /></Field>
          <Stack gap={2}>
            <Checkbox checked={told} onChange={(event) => setTold(event.target.checked)} label="Everyone in it knows that it is recorded, and agrees" hint="In many places the law asks for this." />
            {source !== "file" && <Row gap={2}><span className="ui-muted">“{ASK}”</span><Button size="sm" variant="ghost" icon="copy" onClick={() => void navigator.clipboard.writeText(ASK).then(() => toast.success("Copied", "Paste it into the chat of the call."))}>Copy</Button></Row>}
          </Stack>
          <p className="ui-muted rec-how">{here ? "The words are found on this computer, and no sound leaves it. The first time, a model of about 80 MB is loaded." : "The sound goes to the connected AI in short pieces to be written down."} The sound itself is not kept, only the words.</p>
          {error && <Alert tone="bad">{error}</Alert>}
          <FormActions><Button type="submit" variant="primary" icon="record" loading={busy} disabled={!told || !title.trim() || (source === "file" && !file)}>{source === "file" ? "Write it down" : "Start"}</Button><Button onClick={onClose}>Cancel</Button></FormActions>
        </Stack>
      </form>
    </Dialog>
  );
}
