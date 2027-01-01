"use client";

import type { ReactNode } from "react";
import { useState } from "react";
import { Button, Dialog, Field, FormActions, LinkButton, Stack, Switch, Textarea, useApi, useToast } from "@/components/ui";

type Voice = { enabled: boolean; about: string | null; signature: string | null };
const TEXTS = {
  about: { title: "About you", text: "Who you are, what you do, and how you like your mail handled.", placeholder: "I run a small plumbing firm. Keep replies short and friendly." },
  signature: { title: "Signature", text: "Goes under every draft, exactly as written.", placeholder: "Sam Rivera\nRivera Plumbing" },
} as const;

function SettingRow({ title, text, children }: { title: string; text: ReactNode; children: ReactNode }) {
  return <div className="setting-row"><div><strong>{title}</strong><p>{text}</p></div><div>{children}</div></div>;
}

/** How the assistant writes and how far it may go: a card for each, with its control or the screen that has it. */
export function AssistantSettings({ initial, limits }: { initial: Voice; limits: { about: number; signature: number } }) {
  const api = useApi();
  const toast = useToast();
  const [voice, setVoice] = useState(initial);
  const [editing, setEditing] = useState<keyof typeof TEXTS | null>(null);
  const [text, setText] = useState("");
  async function save(patch: Partial<Voice>) {
    const result = await api.run("/api/drafting/profile", { method: "PUT", body: patch });
    if (!result.ok) return toast.error("Could not save that", result.error);
    setVoice({ ...voice, ...patch });
    setEditing(null);
    toast.success("Saved", "New drafts use it.");
  }
  const edit = (key: keyof typeof TEXTS) => <Button size="sm" aria-label={`Edit: ${TEXTS[key].title}`} onClick={() => { setText(voice[key] ?? ""); setEditing(key); }}>Edit</Button>;
  const more = (href: string, title: string) => <LinkButton size="sm" href={href} aria-label={`Edit: ${title}`}>Edit</LinkButton>;
  return (
    <Stack gap={6}>
      <section>
        <h2>Drafts</h2>
        <div className="setting-rows">
          <SettingRow title="Write drafts in my voice" text="Uses what you set below. Off, a draft goes by the email alone."><Switch label={<span className="ui-sr-only">Write drafts in my voice</span>} checked={voice.enabled} disabled={api.busy} onChange={(event) => void save({ enabled: event.target.checked })} /></SettingRow>
          <SettingRow title="What may happen without asking" text="Automatic sending, daily limits, and how sure the AI must be.">{more("/settings", "What may happen without asking")}</SettingRow>
        </div>
      </section>
      <section>
        <h2>Your voice</h2>
        <div className="setting-rows">
          <SettingRow title="Writing style" text="Tone, length, greeting and languages.">{more("/drafting", "Writing style")}</SettingRow>
          <SettingRow title={TEXTS.about.title} text={voice.about ? <span className="rules-when">{voice.about}</span> : TEXTS.about.text}>{edit("about")}</SettingRow>
          <SettingRow title={TEXTS.signature.title} text={voice.signature ? <span className="rules-when">{voice.signature}</span> : TEXTS.signature.text}>{edit("signature")}</SettingRow>
          <SettingRow title="Learn from what I sent" text="Reads your sent mail and suggests a style you can change.">{more("/drafting/style", "Learn from what I sent")}</SettingRow>
        </div>
      </section>
      <section>
        <h2>What it knows</h2>
        <div className="setting-rows">
          <SettingRow title="Facts" text="Prices, opening hours, policies: what a reply may need.">{more("/drafting/facts", "Facts")}</SettingRow>
          <SettingRow title="Saved replies" text="Answers you give often.">{more("/drafting/replies", "Saved replies")}</SettingRow>
        </div>
      </section>
      <Dialog open={editing !== null} onClose={() => setEditing(null)} title={editing ? TEXTS[editing].title : ""} description={editing ? TEXTS[editing].text : undefined}>
        {editing && (
          <form onSubmit={(event) => { event.preventDefault(); void save({ [editing]: text.trim() || null }); }}>
            <Stack gap={3}>
              <Field label={TEXTS[editing].title}><Textarea data-autofocus rows={6} value={text} maxLength={limits[editing]} placeholder={TEXTS[editing].placeholder} onChange={(event) => setText(event.target.value)} /></Field>
              <FormActions><Button type="submit" variant="primary" loading={api.busy}>Save</Button><Button onClick={() => setEditing(null)}>Cancel</Button></FormActions>
            </Stack>
          </form>
        )}
      </Dialog>
    </Stack>
  );
}
