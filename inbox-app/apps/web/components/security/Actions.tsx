"use client";

import { Alert, Button, Row, useApi, useConfirm, useToast } from "@/components/ui";

/** "That was me" / "Not me" for a sign-in from a new device. */
export function DeviceAnswer({ id, device }: { id: string; device: string }) {
  const api = useApi();
  const toast = useToast();
  const confirm = useConfirm();
  async function answer(mine: boolean) {
    if (!mine && !(await confirm({ title: "This was not you?", message: `${device} is signed out now. Whoever it was got past the first step of your sign-in, so also change the password of the account you sign in with.`, confirmLabel: "Sign it out", danger: true }))) return;
    const result = await api.run<{ ended: boolean }>(`/api/security/sign-ins/${id}`, { body: { mine } });
    if (!result.ok) return toast.error("That did not work", result.error);
    if (mine) toast.success("Thanks. That device is known now");
    else toast.success(result.data.ended ? "That device is signed out" : "Noted", result.data.ended ? undefined : "It was no longer signed in, or it is the device you are using.");
  }
  return <Row><Button size="sm" loading={api.busy} onClick={() => answer(true)}>That was me</Button><Button size="sm" variant="danger" disabled={api.busy} onClick={() => answer(false)}>Not me</Button></Row>;
}

/** Withdraws one connection or key at once. */
export function RevokeButton({ url, title, message, label = "Revoke", done }: { url: string; title: string; message: string; label?: string; done: string }) {
  const api = useApi();
  const toast = useToast();
  const confirm = useConfirm();
  return (
    <Button size="sm" variant="danger" loading={api.busy} onClick={async () => {
      if (!(await confirm({ title, message, confirmLabel: label, danger: true }))) return;
      const result = await api.run<{ note?: string | null }>(url, { method: "DELETE" });
      if (!result.ok) toast.error("Nothing was changed", result.error);
      else if (result.data.note) toast({ title: done, description: result.data.note, tone: "warn", duration: 12_000 });
      else toast.success(done);
    }}>{label}</Button>
  );
}

export function SampleButton() {
  const api = useApi();
  const toast = useToast();
  return (
    <Button icon="flask" loading={api.busy} onClick={async () => {
      const result = await api.run<{ added: number }>("/api/security/sample");
      if (!result.ok) toast.error("Nothing was added", result.error);
      else if (result.data.added) toast.success("Sample data added", `${result.data.added} records. Sign-ins and your own log stay real.`);
      else toast.success("The sample data is there already");
    }}>Fill with sample data</Button>
  );
}

export function TurnRuleBackOn() {
  const api = useApi();
  const toast = useToast();
  return (
    <Alert tone="warn" title="These domains are not being blocked right now" actions={<Button size="sm" loading={api.busy} onClick={async () => {
      const result = await api.run("/api/security/domains", { method: "PUT" });
      if (result.ok) toast.success("Blocking is on again");
      else toast.error("That did not work", result.error);
    }}>Turn it back on</Button>}>The rule behind this list was turned off or deleted on the Rules screen.</Alert>
  );
}
