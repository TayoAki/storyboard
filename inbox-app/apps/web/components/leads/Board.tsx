"use client";

import type { Lead360, LeadStage, LostReason, Money } from "@app/db";
import Link from "next/link";
import { useState } from "react";
import { Badge, DropdownMenu, Grow, IconButton, LinkButton, Row } from "@/components/ui";
import { moneys, money, plainDay } from "@/components/people/format";
import { useMoveLead } from "./MoveLead";
import "./leads.css";

export type BoardColumn = { stage: LeadStage; leads: Lead360[]; total: number; value: Money };

/** The pipeline side by side. Drag a card, or use its menu, which works with a keyboard and on a phone. */
export function Board({ columns, reasons, today }: { columns: BoardColumn[]; reasons: LostReason[]; /** YYYY-MM-DD in the account's time zone. */ today: string }) {
  const stages = columns.map((column) => column.stage);
  const { move, dialog } = useMoveLead(stages, reasons);
  const [over, setOver] = useState<string | null>(null);
  const [moving, setMoving] = useState<Lead360 | null>(null);
  const drop = () => { setOver(null); setMoving(null); };
  return (
    <>
      <div className="ld-board" tabIndex={0} role="group" aria-label="Pipeline">
        {columns.map(({ stage, leads, total, value }) => (
          <section key={stage.id} className="ld-column" aria-label={stage.name} data-over={over === stage.id}
            onDragOver={(event) => { if (moving) { event.preventDefault(); setOver(stage.id); } }} onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver(null); }}
            onDrop={(event) => { event.preventDefault(); if (moving && moving.stageId !== stage.id) void move(moving, stage.id); drop(); }}>
            <Row justify="between" nowrap><h2>{stage.name} <span className="ui-muted">{total}</span></h2><span className="ui-muted">{value.length > 0 ? moneys(value) : ""}</span></Row>
            <ul className="ld-cards">
              {leads.map((lead) => (
                <li key={lead.id} className="ld-card" draggable data-moving={moving?.id === lead.id} onDragStart={(event) => { event.dataTransfer.effectAllowed = "move"; event.dataTransfer.setData("text/plain", lead.title); setMoving(lead); }} onDragEnd={drop}>
                  <Row nowrap align="start" gap={1}>
                    <Grow><Link href={`/leads/${lead.id}`} draggable={false}><strong>{lead.title}</strong></Link><div className="ui-muted">{lead.contactName ?? lead.email}</div></Grow>
                    <DropdownMenu label={`Move ${lead.title}`} trigger={<IconButton icon="more" size="sm" label={`Move ${lead.title}`} />} items={[{ type: "label", label: "Move to" }, ...stages.map((entry) => ({ label: entry.name, checked: entry.id === lead.stageId, disabled: entry.id === lead.stageId, onSelect: () => void move(lead, entry.id) }))]} />
                  </Row>
                  <Row gap={1} style={{ marginTop: "var(--s-2)" }}>
                    {lead.valueCents !== null && <span>{money(lead.valueCents, lead.currency)}</span>}
                    {lead.nextStepOn && lead.kind === "open" && <Badge tone={lead.nextStepOn < today ? "bad" : lead.nextStepOn === today ? "warn" : "neutral"} icon="calendar">{lead.nextStepOn < today ? "Late: " : ""}{plainDay(lead.nextStepOn)}</Badge>}
                    {lead.sequence && <Badge tone={lead.sequence.status === "active" ? "accent" : "warn"} icon="clock">{lead.sequence.status === "active" ? "In a sequence" : "Sequence waits for you"}</Badge>}
                    {lead.lostReason && <Badge>{lead.lostReason}</Badge>}
                  </Row>
                </li>
              ))}
            </ul>
            {total > leads.length && <LinkButton size="sm" variant="ghost" block href={`/leads/list?stage=${stage.id}`}>All {total}</LinkButton>}
          </section>
        ))}
      </div>
      {dialog}
    </>
  );
}
