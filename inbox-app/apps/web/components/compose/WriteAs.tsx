"use client";

import { Field, Row, Select } from "@/components/ui";
import type { ComposerInitial } from "./types";

type Props = {
  initial: Pick<ComposerInitial, "identities" | "signatures">;
  identityId: string | null;
  signatureId: string;
  disabled: boolean;
  onIdentity: (id: string | null) => void;
  onSignature: (id: string) => void;
};

/** Who the email is from, and which signature is under it. Shown only when there is something to choose. */
export function WriteAs({ initial, identityId, signatureId, disabled, onIdentity, onSignature }: Props) {
  if (initial.identities.length === 0 && initial.signatures.length === 0) return null;
  return (
    <Row gap={3} align="start">
      {initial.identities.length > 0 && (
        <div style={{ flex: "2 1 220px" }}>
          <Field label="From">
            <Select value={identityId ?? ""} disabled={disabled} onChange={(event) => onIdentity(event.target.value || null)} options={[{ value: "", label: "This mailbox’s own address" }, ...initial.identities.map((entry) => ({ value: entry.id, label: entry.label }))]} />
          </Field>
        </div>
      )}
      {initial.signatures.length > 0 && (
        <div style={{ flex: "1 1 160px" }}>
          <Field label="Signature">
            <Select value={signatureId} disabled={disabled} onChange={(event) => onSignature(event.target.value)} options={[{ value: "", label: "None" }, ...initial.signatures.map((entry) => ({ value: entry.id, label: entry.name }))]} />
          </Field>
        </div>
      )}
    </Row>
  );
}
