"use client";

import type { Lead360, LeadStage, LostReason } from "@app/db";
import { useState } from "react";
import { Button, Dialog, Field, FormActions, Select, Stack, Textarea } from "@/components/ui";
import { useSave } from "@/components/people/useSave";

type Target = Pick<Lead360, "id" | "title" | "stageId" | "lostReasonId" | "lostNote" | "sequence">;

/** Moving a lead to a stage; asks why when it is lost. Used by the board, the list and the lead's page. */
export function useMoveLead(stages: Pick<LeadStage, "id" | "name" | "kind">[], reasons: LostReason[]) {
  const { save, busy, problem } = useSave();
  const [asking, setAsking] = useState<{ lead: Target; stageId: string } | null>(null);
  const move = async (lead: Target, stageId: string) => {
    const stage = stages.find((entry) => entry.id === stageId);
    if (!stage || (stage.id === lead.stageId && stage.kind !== "lost")) return true;
    if (stage.kind === "lost") { setAsking({ lead, stageId }); return true; }
    return Boolean(await save(`/api/leads/${lead.id}/move`, { body: { stageId }, done: `Moved to ${stage.name}${stage.kind === "won" && lead.sequence ? ". Their sequence has ended" : ""}`, toastErrors: true }));
  };
  const dialog = (
    <Dialog open={asking !== null} onClose={() => setAsking(null)} title={asking ? `Why was “${asking.lead.title}” lost?` : ""} description="Knowing why helps later. You can leave it empty.">
      {asking && <LostForm lead={asking.lead} reasons={reasons} busy={busy} error={problem?.message} onCancel={() => setAsking(null)} onSave={async (body) => { if (await save(`/api/leads/${asking.lead.id}/move`, { body: { stageId: asking.stageId, ...body }, done: "Marked as lost" })) setAsking(null); }} />}
    </Dialog>
  );
  return { move, busy, dialog };
}

function LostForm({ lead, reasons, busy, error, onSave, onCancel }: { lead: Target; reasons: LostReason[]; busy: boolean; error?: string; onSave: (body: { lostReasonId: string | null; lostNote: string | null }) => void; onCancel: () => void }) {
  const [reason, setReason] = useState(lead.lostReasonId ?? "");
  const [note, setNote] = useState(lead.lostNote ?? "");
  return (
    <form onSubmit={(event) => { event.preventDefault(); onSave({ lostReasonId: reason || null, lostNote: note || null }); }}>
      <Stack gap={4}>
        <Field label="Reason"><Select value={reason} onChange={(event) => setReason(event.target.value)} options={[{ value: "", label: "Not sure" }, ...reasons.filter((entry) => !entry.archived || entry.id === lead.lostReasonId).map((entry) => ({ value: entry.id, label: entry.name }))]} /></Field>
        <Field label="Anything to remember" optional><Textarea rows={3} value={note} maxLength={1000} onChange={(event) => setNote(event.target.value)} /></Field>
        {lead.sequence && <p className="ui-muted" style={{ margin: 0 }}>Their sequence “{lead.sequence.name}” ends now.</p>}
        <FormActions error={error}><Button type="submit" variant="primary" loading={busy}>Mark as lost</Button><Button onClick={onCancel}>Cancel</Button></FormActions>
      </Stack>
    </form>
  );
}

/** The stage of one lead, as a choice. */
export function StageSelect({ lead, stages, reasons }: { lead: Target; stages: Pick<LeadStage, "id" | "name" | "kind">[]; reasons: LostReason[] }) {
  const { move, busy, dialog } = useMoveLead(stages, reasons);
  return (
    <>
      <Select aria-label={`Stage of ${lead.title}`} disabled={busy} style={{ width: "auto" }} value={lead.stageId} onChange={(event) => void move(lead, event.target.value)} options={stages.map((stage) => ({ value: stage.id, label: stage.name }))} />
      {dialog}
    </>
  );
}
