"use client";

import type { AssistantMessageRow, AssistantProposalRow } from "@app/db";
import { Alert, Collapsible, DateTime, Icon, Row, Spinner, Stack } from "@/components/ui";
import { ProposalCard } from "./ProposalCard";

const bubble = { padding: "var(--s-3) var(--s-4)", borderRadius: "var(--radius-lg)", maxWidth: "min(100%, 640px)", whiteSpace: "pre-wrap", overflowWrap: "anywhere", lineHeight: 1.5 } as const;

function basedOn(message: AssistantMessageRow): string {
  const emails = message.facts.filter((fact) => fact.kind === "email").length;
  const rules = message.facts.length - emails;
  const parts = [emails && `${emails} email${emails === 1 ? "" : "s"}`, rules && `${rules} rule${rules === 1 ? "" : "s"}`].filter(Boolean);
  return `Based on ${parts.join(" and ")}`;
}

/** The conversation: the user's messages on the right, the assistant's answers with their sources and suggestion cards on the left. */
export function ChatMessages({ messages, slow, onDecided }: { messages: AssistantMessageRow[]; slow: boolean; onDecided: (id: string, status: AssistantProposalRow["status"]) => void }) {
  return (
    <Stack gap={4} role="log" aria-label="Conversation" aria-live="polite">
      {messages.map((message) =>
        message.role === "user" ? (
          <Row key={message.id} justify="end">
            <div style={{ ...bubble, background: "var(--accent-solid)", color: "var(--accent-ink)" }}>
              <span className="ui-sr-only">You: </span>
              {message.content}
            </div>
          </Row>
        ) : (
          <Stack key={message.id} gap={3} style={{ maxWidth: "min(100%, 720px)" }}>
            {message.status === "working" && (
              <div style={{ ...bubble, background: "var(--panel-2)" }}>
                <Row gap={2}>
                  <Spinner size="sm" label="The assistant is answering" />
                  <span className="ui-muted">Looking at your rules and recent activity…</span>
                </Row>
                {slow && <div className="ui-muted" style={{ marginTop: "var(--s-2)" }}>Still waiting. If nothing happens, check that the worker is running (pnpm dev:worker).</div>}
              </div>
            )}
            {message.status === "failed" && <Alert tone="bad" title="No answer this time">{message.error ?? "Something went wrong."} Send your message again to retry.</Alert>}
            {message.status === "done" && (
              <>
                <div style={{ ...bubble, background: "var(--panel-2)" }}>
                  <span className="ui-sr-only">Assistant: </span>
                  {message.content}
                </div>
                {message.notes.length > 0 && (
                  <Alert tone="warn" title="Left out">
                    {message.notes.map((note) => <div key={note}>{note}</div>)}
                  </Alert>
                )}
                {message.proposals.map((proposal) => <ProposalCard key={proposal.id} proposal={proposal} onDecided={onDecided} />)}
                {message.facts.length > 0 && (
                  <Collapsible title={<span className="ui-muted">{basedOn(message)}</span>}>
                    <Stack gap={2} as="ul" style={{ listStyle: "none", margin: 0, padding: "var(--s-2) 0 0" }}>
                      {message.facts.map((fact) => (
                        <li key={fact.ref}>
                          <Row gap={2} align="start" nowrap>
                            <Icon name={fact.kind === "email" ? "mail" : "filter"} size={16} />
                            <div style={{ minWidth: 0, overflowWrap: "anywhere" }}>
                              <div>{fact.title}</div>
                              <div className="ui-muted">
                                {fact.detail}
                                {fact.at && <> · <DateTime value={fact.at} /></>}
                              </div>
                            </div>
                          </Row>
                        </li>
                      ))}
                    </Stack>
                  </Collapsible>
                )}
              </>
            )}
          </Stack>
        ),
      )}
    </Stack>
  );
}
