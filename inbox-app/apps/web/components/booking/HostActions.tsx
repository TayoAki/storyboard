"use client";

import { useEffect, useState } from "react";
import { useShell, Alert, Button, Dialog, Field, Row, Stack, Textarea, useApi, useDisclosure, useToast } from "@/components/ui";
import { SlotPicker, type LoadSlots } from "./SlotPicker";

/** Opening a booking marks it as seen, so the count in the sidebar goes down. */
export function MarkSeen({ id }: { id: string }) {
  const { run } = useApi();
  const { refreshBadges } = useShell();
  useEffect(() => { void run(`/api/booking/bookings/${id}`, { body: { action: "seen" }, refresh: false }).then(() => refreshBadges()); }, [id, run, refreshBadges]);
  return null;
}

export function HostBookingActions({ id, typeId, minutes, zone, zones, guest }: { id: string; typeId: string | null; minutes: number; zone: string; zones: string[]; guest: string }) {
  const api = useApi();
  const toast = useToast();
  const cancel = useDisclosure();
  const move = useDisclosure();
  const [reason, setReason] = useState("");
  const [slot, setSlot] = useState<string | null>(null);
  const [shown, setShown] = useState(zone);
  const load: LoadSlots = async (from, days) => {
    const result = await api.run<{ slots: string[] }>(`/api/booking/types/${typeId}/slots?from=${from}&days=${days}&except=${encodeURIComponent(id)}`, { method: "GET", refresh: false });
    return result.ok ? result.data : { error: result.error };
  };
  const send = async (body: object, done: string, close: () => void) => {
    const result = await api.run<{ emailed?: boolean }>(`/api/booking/bookings/${id}`, { body });
    if (!result.ok) return;
    close();
    toast.success(done, result.data.emailed === false ? "Your daily limit for guest emails was reached, so tell your guest yourself." : undefined);
  };
  return (
    <Row>
      {typeId && <Button icon="clock" onClick={() => { api.clearError(); move.onOpen(); }}>Move</Button>}
      <Button variant="danger" icon="close" onClick={() => { api.clearError(); cancel.onOpen(); }}>Cancel booking</Button>
      <Dialog open={cancel.open} onClose={cancel.onClose} title="Cancel this booking?" description={`${guest} is told by email, and the time is free again.`}
        footer={<><Button onClick={cancel.onClose}>Keep it</Button><Button variant="danger" loading={api.busy} onClick={() => send({ action: "cancel", reason }, "Booking cancelled", cancel.onClose)}>Cancel booking</Button></>}>
        <Stack gap={3}><Field label="Message to your guest" optional><Textarea rows={3} maxLength={500} value={reason} onChange={(event) => setReason(event.target.value)} /></Field>{api.error && <Alert tone="bad">{api.error}</Alert>}</Stack>
      </Dialog>
      <Dialog open={move.open} onClose={move.onClose} title="Move this booking" size="lg" description={`${guest} gets an email with the new time.`}
        footer={<><Button onClick={move.onClose}>Close</Button><Button variant="primary" disabled={!slot} loading={api.busy && slot !== null} onClick={() => send({ action: "move", start: slot }, "Booking moved", move.onClose)}>Move it</Button></>}>
        <Stack gap={3}><SlotPicker load={load} minutes={minutes} value={slot} onChange={setSlot} zone={shown} onZone={setShown} zones={zones} />{api.error && <Alert tone="bad">{api.error}</Alert>}</Stack>
      </Dialog>
    </Row>
  );
}
