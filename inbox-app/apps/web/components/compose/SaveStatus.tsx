"use client";

import { Button, Icon, Row, Spinner } from "@/components/ui";
import type { SaveState } from "./useAutosave";

/** The autosave state in words: Saved, Saving, or why it could not be saved. Announced to screen readers. */
export function SaveStatus({ state, hasDraft, onRetry }: { state: SaveState; hasDraft: boolean; onRetry: (retryCreate: boolean) => void }) {
  let content: React.ReactNode = null;
  if (state.kind === "saving") content = <><Spinner size="sm" /> <span>Saving…</span></>;
  else if (state.kind === "saved") content = <><Icon name="check" size={14} /> <span>Saved to Drafts</span></>;
  else if (state.kind === "waiting") content = <span>{hasDraft ? "Changes not saved yet" : "Not saved yet"}</span>;
  else if (state.kind === "blocked") content = <span>Add a recipient under To and this will be saved as a draft.</span>;
  else if (state.kind === "locked") content = <><Icon name="lock" size={14} /> <span>{state.message}</span></>;
  else if (state.kind === "pristine") content = hasDraft ? <><Icon name="check" size={14} /> <span>Saved to Drafts</span></> : null;

  if (state.kind === "error") {
    return (
      <div role="alert" data-save-state="error">
        <Row gap={2} align="center">
          <Icon name="alert" size={14} />
          <strong>Could not save.</strong>
          <Button size="sm" onClick={() => onRetry(state.retryCreate)}>Try again</Button>
        </Row>
        <div className="ui-muted">
          {state.message}
          {state.retryCreate && " Trying again makes a new draft; if the first attempt did get through, you may find two in Drafts."}
        </div>
      </div>
    );
  }
  return (
    <div className="ui-muted" role="status" aria-live="polite" data-save-state={state.kind} style={{ display: "inline-flex", alignItems: "center", gap: "var(--s-1)", minHeight: 24 }}>
      {content}
    </div>
  );
}
