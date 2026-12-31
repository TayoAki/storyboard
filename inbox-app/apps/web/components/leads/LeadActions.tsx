"use client";

import type { Lead360, LeadStage, LostReason } from "@app/db";
import { Button, Dialog, DropdownMenu, IconButton, LinkButton, useConfirm, useDisclosure } from "@/components/ui";
import { useSave } from "@/components/people/useSave";
import { LeadForm, type LeadFormProps } from "./LeadForm";
import { StageSelect } from "./MoveLead";

export function LeadActions({ lead, stages, reasons, sequences, form }: { lead: Lead360; stages: LeadStage[]; reasons: LostReason[]; sequences: { id: string; name: string }[]; form: Omit<LeadFormProps, "lead" | "onDone"> }) {
  const edit = useDisclosure();
  const confirm = useConfirm();
  const { save, busy } = useSave();
  const enroll = (id: string, name: string) => save<{ started: number; refused: { reason: string }[] }>(`/api/sequences/${id}/people`, { body: { people: [{ contactId: lead.contactId, leadId: lead.id }] }, done: (data) => (data.started ? `Started in “${name}”` : `Not started: ${data.refused[0]?.reason ?? "not possible"}`), toastErrors: true });
  return (
    <>
      <StageSelect lead={lead} stages={stages} reasons={reasons} />
      <LinkButton icon="edit" href={`/mail/compose?to=${encodeURIComponent(lead.email)}&returnTo=${encodeURIComponent(`/leads/${lead.id}`)}`}>Write to them</LinkButton>
      {!lead.sequence && lead.kind === "open" && sequences.length > 0 && <DropdownMenu label="Start a sequence" trigger={<Button icon="clock" iconEnd="chevron-down" loading={busy}>Start a sequence</Button>} items={sequences.map((sequence) => ({ label: sequence.name, onSelect: () => void enroll(sequence.id, sequence.name) }))} />}
      <DropdownMenu label="More" trigger={<IconButton icon="more" label="More" variant="secondary" />} items={[
        { label: "Edit", icon: "edit", onSelect: edit.onOpen }, { type: "separator" },
        { label: "Delete", icon: "trash", danger: true, onSelect: async () => { if (await confirm({ title: `Delete the lead “${lead.title}”?`, message: `Its notes go too${lead.sequence ? ", and the sequence that runs for it stops" : ""}. The person stays.`, confirmLabel: "Delete", danger: true })) await save(`/api/leads/${lead.id}`, { method: "DELETE", done: "Lead deleted", goTo: "/leads", toastErrors: true }); } },
      ]} />
      <Dialog open={edit.open} onClose={edit.onClose} title="Edit lead" size="lg"><LeadForm {...form} lead={lead} onDone={edit.onClose} /></Dialog>
    </>
  );
}
