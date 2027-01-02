"use client";

import { useEffect, useState } from "react";
import { Alert, Badge, Button, Card, Grow, RelativeTime, Row, Stack, Switch, useApi, useToast } from "@/components/ui";
import { canNotify, isApple, isInstalled, subscribe, thisSubscription } from "./browser";

export type DeviceView = { id: string; label: string; current: boolean; lastOkAt: string | null };
type State = "looking" | "off" | "on" | "blocked" | "install-first" | "unsupported";

/** Notifications on the device in your hands, and the others that are switched on. */
export function DeviceCard({ publicKey, devices, channelId, mayAdd }: { publicKey: string | null; devices: DeviceView[]; channelId: string | null; mayAdd: boolean }) {
  const api = useApi();
  const toast = useToast();
  const [state, setState] = useState<State>("looking");
  const [busy, setBusy] = useState(false);
  const here = devices.some((device) => device.current);
  useEffect(() => {
    if (!canNotify()) return setState(isApple() && !isInstalled() ? "install-first" : "unsupported");
    if (Notification.permission === "denied") return setState("blocked");
    void thisSubscription().then((subscription) => setState(subscription && here ? "on" : "off"), () => setState("off"));
  }, [here]);

  async function turnOn() {
    if (!publicKey) return;
    setBusy(true);
    try {
      const subscription = await subscribe(publicKey);
      if (subscription === "refused") return setState(Notification.permission === "denied" ? "blocked" : "off");
      const result = await api.run("/api/phone", { body: { subscription: subscription.toJSON() } });
      if (!result.ok) return void toast.error("Could not turn them on", result.error);
      setState("on");
      toast.success("Notifications are on for this device");
    } catch {
      toast.error("Could not turn them on", "The browser did not allow it. Private windows often do not.");
    } finally {
      setBusy(false);
    }
  }
  async function turnOff(device?: DeviceView) {
    setBusy(true);
    const subscription = device && !device.current ? null : await thisSubscription().catch(() => null);
    const result = await api.run("/api/phone", { method: "DELETE", body: device ? { id: device.id } : { endpoint: subscription?.endpoint ?? "" } });
    // The browser’s own subscription stays: another mailbox may use it on this device.
    if (result.ok && (!device || device.current)) setState("off");
    if (!result.ok) toast.error("Could not turn it off", result.error);
    setBusy(false);
  }
  const others = devices.filter((device) => !device.current);
  return (
    <Card title="Notifications" description="The sender, the subject and why. Never the text of an email.">
      <Stack gap={4}>
        {!publicKey ? <Alert tone="warn" title="Not set up on this server">Whoever runs it has to set APP_ENCRYPTION_KEY.</Alert>
          : state === "install-first" ? <Alert tone="info" title="Put the app on your home screen first">An iPhone or iPad allows notifications only then. Open it from there and come back to this page.</Alert>
          : state === "unsupported" ? <Alert tone="info" title="This browser cannot show notifications">Chrome, Edge, Firefox and Safari can. Private windows often cannot.</Alert>
          : state === "blocked" ? <Alert tone="warn" title="Blocked on this device">Allow notifications for this site in the settings of your browser or phone, then load this page again.</Alert>
          : <Switch label="On this device" checked={state === "on"} disabled={busy || state === "looking" || (!mayAdd && state !== "on")} onChange={(event) => void (event.target.checked ? turnOn() : turnOff(devices.find((device) => device.current)))} />}
        {others.length > 0 && (
          <Stack gap={2}>
            <strong>Also on</strong>
            {others.map((device) => (
              <Row key={device.id} gap={3}>
                <Grow>{device.label} {device.lastOkAt ? <span className="ui-muted">last told <RelativeTime value={device.lastOkAt} /></span> : <Badge>Nothing sent yet</Badge>}</Grow>
                <Button size="sm" disabled={busy} aria-label={`Turn off on ${device.label}`} onClick={() => void turnOff(device)}>Turn off</Button>
              </Row>
            ))}
          </Stack>
        )}
        {devices.length > 0 && channelId && (
          <Row>
            <Button size="sm" icon="send" disabled={api.busy || !mayAdd} onClick={async () => {
              const result = await api.run("/api/phone", { body: { test: true } });
              if (result.ok) toast.success("A test is on its way");
              else toast.error("Could not send a test", result.error);
            }}>Send a test</Button>
          </Row>
        )}
      </Stack>
    </Card>
  );
}

/** Whether what waits for approval is told on these devices. */
export function ApprovalSwitch({ on, elsewhere, disabled }: { on: boolean; elsewhere: string | null; disabled: boolean }) {
  const api = useApi();
  const toast = useToast();
  return (
    <Switch
      label="When something waits for your approval" hint={elsewhere ? `Now told in ${elsewhere}. Turning this on moves it here.` : undefined} checked={on} disabled={disabled || api.busy}
      onChange={async (event) => {
        const result = await api.run("/api/phone/approvals", { method: "PUT", body: { on: event.target.checked } });
        if (!result.ok) toast.error("Could not change it", result.error);
      }}
    />
  );
}
