"use client";

import { EXAMPLE_EMAIL, EXAMPLE_WITHOUT_PROFILE, PROFILE_LIMITS, exampleDraft, type WritingProfile } from "@app/core";
import { useMemo, useState } from "react";
import {
  Alert, Button, Card, CodeBlock, Field, FormActions, Grid, Input, RadioGroup, Stack, Switch, TagInput, Textarea, useApi, useToast,
} from "@/components/ui";

type Editable = Omit<WritingProfile, "learnedStyle">;
const same = (a: Editable, b: Editable) => JSON.stringify(a) === JSON.stringify(b);

/** The writing profile, with an example reply that changes as the choices change. */
export function ProfileForm({ initial }: { initial: Editable }) {
  const api = useApi();
  const toast = useToast();
  const [saved, setSaved] = useState(initial);
  const [profile, setProfile] = useState(initial);
  const [field, setField] = useState<string | null>(null);
  const set = <K extends keyof Editable>(key: K, value: Editable[K]) => setProfile((current) => ({ ...current, [key]: value }));
  const example = useMemo(() => exampleDraft(profile), [profile]);
  const dirty = !same(profile, saved);

  async function save() {
    setField(null);
    const result = await api.run<{ profile: Editable }>("/api/drafting/profile", { method: "PUT", body: profile });
    if (result.ok) {
      setSaved(profile);
      toast.success("Writing profile saved", "New drafts will use it.");
    } else {
      setField(/name/i.test(result.error) ? "yourName" : null);
    }
  }

  async function toggle(enabled: boolean) {
    const result = await api.run("/api/drafting/profile", { method: "PUT", body: { enabled } });
    if (!result.ok) return toast.error("Could not change the setting", result.error);
    setProfile((current) => ({ ...current, enabled }));
    setSaved((current) => ({ ...current, enabled }));
    toast.success(enabled ? "Drafts now use your profile" : "Drafts no longer use your profile");
  }

  const text = (key: "yourName" | "company" | "greeting" | "signOff") => ({
    value: profile[key] ?? "", maxLength: PROFILE_LIMITS[key], onChange: (event: React.ChangeEvent<HTMLInputElement>) => set(key, event.target.value || null),
  });
  const area = (key: "neverSay" | "about" | "signature") => ({
    value: profile[key] ?? "", maxLength: PROFILE_LIMITS[key], onChange: (event: React.ChangeEvent<HTMLTextAreaElement>) => set(key, event.target.value || null),
  });

  return (
    <Stack gap={5}>
      <Card>
        <Switch
          label="Use my profile, saved replies and facts when the app drafts a reply"
          hint="Turn off to draft from the email and the rule's guidance alone. Your settings are kept."
          checked={profile.enabled} disabled={api.busy} onChange={(event) => toggle(event.target.checked)}
        />
      </Card>
      {!profile.enabled && <Alert tone="warn" title="Your profile is switched off">You can still edit it. Drafts will ignore it until you switch it back on.</Alert>}

      <Grid min={320} gap={5}>
        <form onSubmit={(event) => { event.preventDefault(); void save(); }}>
          <Stack gap={4}>
            <Grid>
              <Field label="What you call yourself" hint="As you would sign an email." error={field === "yourName" ? api.error ?? undefined : undefined}><Input {...text("yourName")} placeholder="Sam Rivera" /></Field>
              <Field label="Your company" optional><Input {...text("company")} placeholder="Rivera Plumbing" /></Field>
            </Grid>
            <Grid>
              <Field label="How you start an email" hint="Leave empty to let the tone decide. You can use {{first_name}}."><Input {...text("greeting")} placeholder="Hi {{first_name}}," /></Field>
              <Field label="How you sign off" hint="The line before your name."><Input {...text("signOff")} placeholder="Cheers," /></Field>
            </Grid>
            <RadioGroup
              label="Formal or relaxed?" name="formality" inline value={profile.formality} onChange={(value) => set("formality", value as Editable["formality"])}
              options={[{ value: "formal", label: "Formal" }, { value: "neutral", label: "In between" }, { value: "relaxed", label: "Relaxed" }]}
            />
            <RadioGroup
              label="Short or detailed?" name="length" inline value={profile.length} onChange={(value) => set("length", value as Editable["length"])}
              options={[{ value: "short", label: "Short", hint: "Two to four sentences" }, { value: "medium", label: "Medium", hint: "One or two paragraphs" }, { value: "detailed", label: "Detailed", hint: "Every point answered" }]}
            />
            <Field label="Languages you reply in" hint="The first is used when an email is in a language not listed. Press Enter after each.">
              <TagInput value={profile.languages} onChange={(value) => set("languages", value)} max={PROFILE_LIMITS.languages} placeholder="English" validate={(entry) => (entry.length > PROFILE_LIMITS.language ? "That name is too long." : null)} />
            </Field>
            <Field label="Things you never say or promise" hint="For example: never promise a delivery date; never quote a price by email; no discounts.">
              <Textarea rows={3} {...area("neverSay")} />
            </Field>
            <Field label="About you" hint="Anything that helps a reply sound like you: what you do, who writes to you, how you like to come across." optional>
              <Textarea rows={4} {...area("about")} />
            </Field>
            <Field label="Signature" hint="Added under the sign-off, exactly as written." optional>
              <Textarea rows={3} {...area("signature")} placeholder={"Sam Rivera\nRivera Plumbing"} />
            </Field>
            <FormActions error={field ? undefined : api.error}>
              <Button type="submit" variant="primary" loading={api.busy} disabled={!dirty}>Save profile</Button>
              <Button disabled={!dirty || api.busy} onClick={() => setProfile(saved)}>Undo changes</Button>
              {dirty && <span className="ui-muted">Not saved yet</span>}
            </FormActions>
          </Stack>
        </form>

        <Stack gap={4}>
          <Card title="What your choices change" description="A fixed example, updated as you type. It is not written by AI: use “Try a draft” to see a real one.">
            <Stack gap={3}>
              <div>
                <div className="ui-muted">The email</div>
                <CodeBlock aria-label="Example email">{`From: ${EXAMPLE_EMAIL.fromName}\nSubject: ${EXAMPLE_EMAIL.subject}\n\n${EXAMPLE_EMAIL.body}`}</CodeBlock>
              </div>
              <div>
                <div className="ui-muted">A reply with your choices</div>
                <CodeBlock aria-label="Example reply with your choices" data-example="with">{example.text}</CodeBlock>
              </div>
              <div>
                <div className="ui-muted">The same reply with no profile</div>
                <CodeBlock aria-label="Example reply with no profile">{EXAMPLE_WITHOUT_PROFILE}</CodeBlock>
              </div>
              {profile.languages.length > 0 && <p className="ui-muted">Replies in {profile.languages.join(", ")}; an email in another language is answered in {profile.languages[0]}.</p>}
              {profile.neverSay && <p className="ui-muted">Every draft is told never to say or promise what you listed.</p>}
            </Stack>
          </Card>
        </Stack>
      </Grid>
    </Stack>
  );
}
