"use client";

import type { LeadStage, StageKind } from "@app/db";
import { useState } from "react";
import { Alert, Badge, Button, Card, Field, FormActions, Grow, IconButton, Input, Row, Select, Stack } from "@/components/ui";
import { useSave } from "@/components/people/useSave";
import { plural } from "@/components/people/format";

type Draft = { key: string; id?: string; name: string; kind: StageKind; leads: number };
const KIND: Record<StageKind, string> = { open: "Open", won: "Won", lost: "Lost" };

/** The whole pipeline at once: names, order, new stages, and where leads go when a stage is taken out. */
export function StageEditor({ stages }: { stages: LeadStage[] }) {
  const { save, busy, problem } = useSave();
  const [list, setList] = useState<Draft[]>(stages.map((stage) => ({ key: stage.id, ...stage })));
  const [gone, setGone] = useState<Draft[]>([]);
  const [moveTo, setMoveTo] = useState<Record<string, string>>({});
  const [count, setCount] = useState(0);
  const shift = (index: number, by: number) => setList((now) => { const next = [...now]; const [item] = next.splice(index, 1); next.splice(index + by, 0, item!); return next; });
  const remove = (stage: Draft) => { setList((now) => now.filter((entry) => entry.key !== stage.key)); if (stage.id && stage.leads > 0) setGone((now) => [...now, stage]); };
  const add = () => { setCount(count + 1); setList((now) => { const at = now.findIndex((stage) => stage.kind !== "open"); const next = [...now]; next.splice(at < 0 ? now.length : at, 0, { key: `new${count}`, name: "", kind: "open", leads: 0 }); return next; }); };
  const openCount = list.filter((stage) => stage.kind === "open").length;

  return (
    <Card title="Your stages" description="From left to right on the board. Won and lost close a lead; there is one of each.">
      <form onSubmit={(event) => { event.preventDefault(); void save("/api/leads/stages", { method: "PUT", body: { stages: list.map(({ id, name, kind }) => ({ id, name, kind })), moveTo }, done: "Stages saved" }).then((ok) => ok && setGone([])); }}>
        <Stack gap={3}>
          {list.map((stage, index) => (
            <Row key={stage.key} gap={2}>
              <Grow style={{ flexBasis: 180 }}><Input aria-label={`Name of stage ${index + 1}`} value={stage.name} maxLength={40} onChange={(event) => setList(list.map((entry) => (entry.key === stage.key ? { ...entry, name: event.target.value } : entry)))} /></Grow>
              <Badge tone={stage.kind === "won" ? "good" : stage.kind === "lost" ? "neutral" : "info"}>{KIND[stage.kind]}</Badge>
              <span className="ui-muted" style={{ minWidth: 60 }}>{plural(stage.leads, "lead")}</span>
              <Row gap={0} nowrap>
                <IconButton icon="chevron-up" label={`Move ${stage.name || "the new stage"} earlier`} disabled={index === 0} onClick={() => shift(index, -1)} />
                <IconButton icon="chevron-down" label={`Move ${stage.name || "the new stage"} later`} disabled={index === list.length - 1} onClick={() => shift(index, 1)} />
                <IconButton icon="trash" label={`Take out ${stage.name || "the new stage"}`} disabled={stage.kind !== "open" || openCount < 2} onClick={() => remove(stage)} />
              </Row>
            </Row>
          ))}
          <Row><Button icon="plus" size="sm" onClick={add} disabled={list.length >= 12}>Add a stage</Button></Row>
          {gone.map((stage) => (
            <Alert key={stage.key} tone="warn" title={`“${stage.name}” goes. Its ${plural(stage.leads, "lead")} must go somewhere.`}>
              <Field label="Move them to"><Select value={moveTo[stage.id!] ?? ""} placeholder="Choose a stage" onChange={(event) => setMoveTo({ ...moveTo, [stage.id!]: event.target.value })} options={list.filter((entry) => entry.id && entry.kind === "open").map((entry) => ({ value: entry.id!, label: entry.name }))} /></Field>
            </Alert>
          ))}
          <FormActions error={problem?.message}><Button type="submit" variant="primary" loading={busy}>Save</Button></FormActions>
        </Stack>
      </form>
    </Card>
  );
}
