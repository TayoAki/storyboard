"use client";

import { clock, turnsOf, type Line, type Side, type Turn } from "@app/core";
import { useState } from "react";
import { Button, Checkbox, Dialog, EmptyState, Field, FormActions, Input, Row, SearchInput, Select, Stack, useApi } from "@/components/ui";

const lineId = (ms: number) => `at-${ms}`;
function Marked({ text, words }: { text: string; words: string }) {
  if (!words) return <>{text}</>;
  const parts: React.ReactNode[] = [];
  const low = text.toLowerCase();
  let from = 0;
  for (let at = low.indexOf(words); at >= 0; at = low.indexOf(words, from)) { parts.push(text.slice(from, at), <mark key={at}>{text.slice(at, at + words.length)}</mark>); from = at + words.length; }
  return <>{parts}{text.slice(from)}</>;
}

/** Says who was speaking: one of the people in the meeting, or a name. */
function WhoDialog({ id, turn, people, onClose }: { id: string; turn: Turn; people: Side[]; onClose: () => void }) {
  const api = useApi();
  const names = people.map((person) => person.name || person.email);
  const [choice, setChoice] = useState(names.includes(turn.speaker) ? turn.speaker : names[0] ?? "other");
  const [name, setName] = useState("");
  const [everywhere, setEverywhere] = useState(turn.track !== "room");
  return (
    <Dialog open size="sm" onClose={onClose} title="Who is speaking?">
      <form onSubmit={async (event) => {
        event.preventDefault();
        const said = choice === "other" ? name : choice;
        for (const line of everywhere ? turn.lines.slice(0, 1) : turn.lines) if (!(await api.run(`/api/meetings/recordings/${id}/speaker`, { method: "PUT", body: { track: line.track, atMs: line.atMs, name: said, everywhere } })).ok) return;
        onClose();
      }}>
        <Stack gap={4}>
          <Field label="Name"><Select value={choice} onChange={(event) => setChoice(event.target.value)} options={[...names.map((one) => ({ value: one, label: one })), { value: "other", label: "Someone else" }]} /></Field>
          {choice === "other" && <Field label="Their name"><Input value={name} maxLength={80} onChange={(event) => setName(event.target.value)} /></Field>}
          <Checkbox checked={everywhere} onChange={(event) => setEverywhere(event.target.checked)} label={`Everywhere it says “${turn.speaker || "no name"}”`} />
          <FormActions error={api.error}><Button type="submit" variant="primary" loading={api.busy} disabled={choice === "other" && !name.trim()}>Save</Button></FormActions>
        </Stack>
      </form>
    </Dialog>
  );
}

/** What was said, with who and when. Words can be looked for. */
export function Transcript({ id, lines, people, canChange }: { id: string; lines: Line[]; people: Side[]; canChange: boolean }) {
  const [query, setQuery] = useState("");
  const [who, setWho] = useState<Turn | null>(null);
  const words = query.trim().toLowerCase();
  const all = turnsOf(lines, people);
  const shown = words ? all.filter((turn) => turn.lines.map((line) => line.text).join(" ").toLowerCase().includes(words) || turn.speaker.toLowerCase().includes(words)) : all;
  return (
    <Stack gap={4}>
      <Row gap={3}><div style={{ flex: "1 1 240px", maxWidth: 420 }}><SearchInput aria-label="Search the transcript" placeholder="Search the transcript" value={query} onChange={setQuery} /></div>{words && <span className="ui-muted" role="status">{shown.length} {shown.length === 1 ? "place" : "places"}</span>}</Row>
      {shown.length === 0 && <EmptyState icon="search" title="Nobody said that" description="Try another word." />}
      <ol className="rec-turns">
        {shown.map((turn) => (
          <li key={`${turn.track}-${turn.atMs}`} id={lineId(turn.atMs)}>
            <span className="rec-at">{clock(turn.atMs)}</span>
            <div>
              {(turn.speaker || canChange) && (canChange
                ? <button type="button" className="rec-who" data-side={turn.track} title="Say who is speaking" onClick={() => setWho(turn)}>{turn.speaker || <span className="ui-muted">Who?</span>}</button>
                : <strong>{turn.speaker}</strong>)}
              {/* Every line can be jumped to from a decision or an action item, also those inside a turn. */}
              <p>{turn.lines.map((line, at) => <span key={line.atMs} id={at ? lineId(line.atMs) : undefined}>{at > 0 && " "}<Marked text={line.text} words={words} /></span>)}</p>
            </div>
          </li>
        ))}
      </ol>
      {who && <WhoDialog id={id} turn={who} people={people} onClose={() => setWho(null)} />}
    </Stack>
  );
}
