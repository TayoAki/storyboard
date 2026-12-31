"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { Alert, Button, Card, CopyButton, DownloadButton, Field, FormActions, Input, Row, Stack, useConfirm, useToast } from "@/components/ui";
import { useSensitive } from "./useSensitive";

/** Recovery codes, shown this once. They are kept only as fingerprints, so nothing can show them again. */
export function RecoveryCodes({ codes, onDone, done = "I have saved them" }: { codes: string[]; onDone: () => void; done?: string }) {
  const text = codes.join("\n");
  return (
    <Card title="Save your recovery codes" description="Each one lets you in once without your phone. This is the only time they are shown.">
      <Stack gap={4}>
        <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(200px, 1fr))", gap: "var(--s-2)", fontFamily: "var(--font-mono)" }}>
          {codes.map((code) => <li key={code}>{code}</li>)}
        </ul>
        <Row>
          <CopyButton text={text} label="Copy all" />
          <DownloadButton filename="inbox-app-recovery-codes.txt" type="text/plain" content={() => `Recovery codes for Inbox app. Each works once.\n\n${text}\n`}>Save as a file</DownloadButton>
        </Row>
        <Alert tone="warn" title="Keep them away from your phone">If you lose the phone and the codes, nobody can let you back in.</Alert>
        <Row><Button variant="primary" onClick={onDone}>{done}</Button></Row>
      </Stack>
    </Card>
  );
}

/** Set-up: scan, then type the first code. `path` and `size` draw the QR code, made on this server. */
export function SetUpTwoStep({ qr, readable, plain }: { qr: { path: string; size: number }; readable: string; plain: string }) {
  const router = useRouter();
  const sensitive = useSensitive();
  const [codes, setCodes] = useState<string[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const code = String(new FormData(event.currentTarget).get("code") ?? "");
    const result = await sensitive.run<{ recoveryCodes: string[] }>("/api/security/two-step", { body: { code }, refresh: false });
    if (result.ok) setCodes(result.data.recoveryCodes);
    else setError(result.cancelled ? null : result.error);
  }

  if (codes) return <Stack gap={4}><Alert tone="good" title="Two-step sign-in is on">Your other devices were signed out.</Alert><RecoveryCodes codes={codes} onDone={() => router.refresh()} /></Stack>;
  return (
    <Card title="Set it up" description="Use any authenticator app, such as the one built into your phone’s password manager.">
      <form onSubmit={submit} noValidate>
        <Stack gap={5}>
          <Row align="start" gap={5}>
            {/* Always dark on white: scanners need the contrast, whatever the theme. */}
            <svg viewBox={`0 0 ${qr.size} ${qr.size}`} width={200} height={200} role="img" aria-label="QR code with your setup key. The same key is written out beside it." style={{ background: "#fff", borderRadius: "var(--radius-sm)", flex: "none" }} shapeRendering="crispEdges"><path d={qr.path} fill="#000" /></svg>
            <div style={{ flex: "1 1 240px", minWidth: 0 }}>
              <Stack gap={3}>
                <p style={{ margin: 0 }}><strong>1.</strong> Scan the code with your app. If you cannot scan, enter this key by hand and choose “time-based”:</p>
                <code style={{ overflowWrap: "anywhere" }}>{readable}</code>
                <Row><CopyButton text={plain} label="Copy key" /></Row>
              </Stack>
            </div>
          </Row>
          <Field label="2. The six digits your app shows" error={error}>
            <Input name="code" inputMode="numeric" autoComplete="one-time-code" maxLength={10} required style={{ maxWidth: 200 }} />
          </Field>
          <FormActions><Button type="submit" variant="primary" loading={sensitive.busy}>Turn on two-step sign-in</Button></FormActions>
        </Stack>
      </form>
      {sensitive.dialog}
    </Card>
  );
}

export function TurnOffButton() {
  const sensitive = useSensitive();
  const confirm = useConfirm();
  const toast = useToast();
  return (
    <>
      <Button variant="danger" loading={sensitive.busy} onClick={async () => {
        if (!(await confirm({ title: "Turn off two-step sign-in?", message: "Signing in will no longer ask for a code. Your key and recovery codes are deleted; setting it up again gives you new ones.", confirmLabel: "Turn it off", danger: true }))) return;
        const result = await sensitive.run("/api/security/two-step", { method: "DELETE" });
        if (result.ok) toast.success("Two-step sign-in is off");
        else if (!result.cancelled) toast.error("It is still on", result.error);
      }}>Turn off</Button>
      {sensitive.dialog}
    </>
  );
}

export function NewCodes({ left }: { left: number }) {
  const router = useRouter();
  const sensitive = useSensitive();
  const confirm = useConfirm();
  const toast = useToast();
  const [codes, setCodes] = useState<string[] | null>(null);
  if (codes) return <RecoveryCodes codes={codes} onDone={() => { setCodes(null); router.refresh(); }} />;
  return (
    <>
      <Button variant={left < 3 ? "primary" : "secondary"} icon="refresh" loading={sensitive.busy} onClick={async () => {
        if (left > 0 && !(await confirm({ title: "Make new recovery codes?", message: "The codes you saved before stop working.", confirmLabel: "Make new codes" }))) return;
        const result = await sensitive.run<{ recoveryCodes: string[] }>("/api/security/recovery-codes", { refresh: false });
        if (result.ok) setCodes(result.data.recoveryCodes);
        else if (!result.cancelled) toast.error("No new codes were made", result.error);
      }}>Make new codes</Button>
      {sensitive.dialog}
    </>
  );
}
