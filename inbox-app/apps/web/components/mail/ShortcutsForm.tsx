"use client";

import { useState, type KeyboardEvent } from "react";
import { Alert, Button, Card, Grid, Row, ShortcutHint, Stack, Switch } from "@/components/ui";
import { changedKeys, keyFromPress, keyProblems, resolveKeys, SHORTCUT_GROUPS, SHORTCUTS, type ShortcutId } from "./shortcuts";
import { useSave } from "./useSave";

/** Choose the keys of the mail screen: press "Change", then the key. */
export function ShortcutsForm({ on: startOn, keys: startKeys }: { on: boolean; keys: Record<string, string> }) {
  const [on, setOn] = useState(startOn);
  const [custom, setCustom] = useState(startKeys);
  const [asking, setAsking] = useState<ShortcutId | null>(null);
  const [notUsable, setNotUsable] = useState(false);
  const { save, busy, problem } = useSave();
  const keys = resolveKeys(custom);
  const problems = keyProblems(custom);
  const changed = JSON.stringify(changedKeys(custom)) !== JSON.stringify(changedKeys(startKeys));
  const press = (id: ShortcutId) => (event: KeyboardEvent) => {
    if (asking !== id || event.key === "Tab" || event.key === "Shift") return;
    event.preventDefault();
    event.stopPropagation();
    if (event.key === "Escape") return setAsking(null);
    const key = keyFromPress(event);
    setNotUsable(key === null);
    if (!key) return;
    setCustom({ ...custom, [id]: key });
    setAsking(null);
  };
  const turn = async (next: boolean) => {
    setOn(next);
    if (!(await save("/api/mail/preferences", { method: "PUT", body: { shortcutsOn: next } }, { done: next ? "Shortcuts are on" : "Shortcuts are off" }))) setOn(!next);
  };
  return (
    <Stack gap={5}>
      <Card><Switch label="Use keyboard shortcuts in Mail" hint="Enter and Esc work either way. No shortcut works while you type in a text box." checked={on} disabled={busy} onChange={(event) => void turn(event.target.checked)} /></Card>
      <Card title="Keys" description="Press “Change”, then the key you want: a letter, a digit or a sign, with or without Shift. Esc leaves it as it is.">
        <Grid min={280} gap={5}>
          {SHORTCUT_GROUPS.map((group) => (
            <section key={group}>
              <h3 style={{ margin: "0 0 var(--s-2)", fontSize: "var(--text-md)" }}>{group}</h3>
              <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: "var(--s-2)" }}>
                {SHORTCUTS.filter((entry) => entry.group === group).map((entry) => (
                  <li key={entry.id}>
                    <Row gap={2} nowrap justify="between">
                      <span style={{ flex: 1, minWidth: 0 }}>{entry.label}</span>
                      <Row gap={2} nowrap style={{ flex: "none" }}>
                        <ShortcutHint keys={keys[entry.id]} />
                        <Button size="sm" variant={asking === entry.id ? "primary" : "ghost"} aria-label={asking === entry.id ? `Press a key for ${entry.label}` : `Change the key for ${entry.label}`} onClick={() => { setNotUsable(false); setAsking(asking === entry.id ? null : entry.id); }} onKeyDown={press(entry.id)} onBlur={() => setAsking(null)}>{asking === entry.id ? "Press a key" : "Change"}</Button>
                      </Row>
                    </Row>
                    {problems[entry.id] && <div className="ui-error" role="alert">{problems[entry.id]}</div>}
                    {asking === entry.id && notUsable && <div className="ui-error" role="alert">That key cannot be used.</div>}
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </Grid>
      </Card>
      {problem && <Alert tone="bad">{problem}</Alert>}
      <Row gap={2}>
        <Button variant="primary" loading={busy} disabled={!changed || Object.keys(problems).length > 0} onClick={() => void save("/api/mail/preferences", { method: "PUT", body: { shortcuts: custom } }, { done: "Your keys are saved" })}>Save the keys</Button>
        <Button disabled={busy || Object.keys(changedKeys(custom)).length === 0} onClick={() => setCustom({})}>Back to the usual keys</Button>
      </Row>
    </Stack>
  );
}
