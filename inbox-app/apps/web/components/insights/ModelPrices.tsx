"use client";

import type { ModelPrice, UsageModel } from "@app/db";
import { useState } from "react";
import { Badge, Button, Dialog, EmptyState, Field, FormActions, Grid, Input, Row, Stack, Table, useApi, useConfirm, useToast, type Column } from "@/components/ui";
import { count, dollars } from "./format";

type Editing = { model: string; known: boolean; price: ModelPrice | null };

const parsePrice = (text: string) => (text.trim() === "" || !Number.isFinite(Number(text)) || Number(text) < 0 ? null : Number(text));

function PriceDialog({ editing, onClose }: { editing: Editing; onClose: () => void }) {
  const api = useApi();
  const toast = useToast();
  const [model, setModel] = useState(editing.model);
  const [input, setInput] = useState(editing.price ? String(editing.price.inputPerMillion) : "");
  const [output, setOutput] = useState(editing.price ? String(editing.price.outputPerMillion) : "");
  const [tried, setTried] = useState(false);
  const inputPrice = parsePrice(input);
  const outputPrice = parsePrice(output);
  const problem = (value: number | null) => (tried && value === null ? "Enter a number of zero or more." : undefined);

  return (
    <Dialog open onClose={onClose} title={editing.price ? "Change price" : "Add a price"} description="Enter what your model provider charges you, in US dollars per million tokens. It is only used to work out the cost shown on this page.">
      <form
        onSubmit={async (event) => {
          event.preventDefault();
          setTried(true);
          if (inputPrice === null || outputPrice === null || model.trim() === "") return;
          const result = await api.run("/api/usage/prices", { method: "PUT", body: { model: model.trim(), inputPerMillion: inputPrice, outputPerMillion: outputPrice } });
          if (result.ok) {
            toast.success("Price saved", `Cost for ${model.trim()} is now shown.`);
            onClose();
          }
        }}
      >
        <Stack gap={4}>
          <Field label="Model" hint={editing.known ? undefined : "Exactly as your provider names it, for example the name shown in the table."} error={tried && model.trim() === "" ? "Enter the model name." : undefined}>
            <Input value={model} onChange={(event) => setModel(event.target.value)} readOnly={editing.known} data-autofocus={editing.known ? undefined : true} />
          </Field>
          <Grid min={160}>
            <Field label="Input, $ per 1M tokens" error={problem(inputPrice)}>
              <Input inputMode="decimal" value={input} onChange={(event) => setInput(event.target.value)} data-autofocus={editing.known ? true : undefined} />
            </Field>
            <Field label="Output, $ per 1M tokens" error={problem(outputPrice)}>
              <Input inputMode="decimal" value={output} onChange={(event) => setOutput(event.target.value)} />
            </Field>
          </Grid>
          <FormActions error={api.error}>
            <Button type="submit" variant="primary" loading={api.busy}>
              Save price
            </Button>
            <Button onClick={onClose}>Cancel</Button>
          </FormActions>
        </Stack>
      </form>
    </Dialog>
  );
}

/** Tokens per model, with the price the user entered (or a prompt to add one). */
export function ModelPrices({ models, prices }: { models: UsageModel[]; prices: ModelPrice[] }) {
  const api = useApi();
  const confirm = useConfirm();
  const toast = useToast();
  const [editing, setEditing] = useState<Editing | null>(null);

  // Models used in the period, then any saved price for a model not used in it.
  const unused = prices.filter((price) => !models.some((model) => model.model === price.model));
  const rows: UsageModel[] = [...models, ...unused.map((price) => ({ model: price.model, modelCalls: 0, tokensIn: 0, tokensOut: 0, price, cost: 0 }))];

  async function remove(model: string) {
    if (!(await confirm({ title: `Remove the price for ${model}?`, message: "Its tokens stay in the table; the cost is no longer shown.", confirmLabel: "Remove", danger: true }))) return;
    const result = await api.run("/api/usage/prices", { method: "DELETE", body: { model } });
    if (result.ok) toast.success("Price removed");
    else toast.error("Could not remove the price", result.error);
  }

  const columns: Column<UsageModel>[] = [
    { key: "model", header: "Model", sortable: true, cell: (row) => <strong>{row.model}</strong> },
    { key: "modelCalls", header: "Emails", sortable: true, align: "right", cell: (row) => count(row.modelCalls) },
    { key: "tokensIn", header: "Tokens in", sortable: true, align: "right", cell: (row) => count(row.tokensIn) },
    { key: "tokensOut", header: "Tokens out", sortable: true, align: "right", cell: (row) => count(row.tokensOut) },
    {
      key: "price", header: "Your price per 1M", nowrap: true,
      cell: (row) => (row.price ? `$${row.price.inputPerMillion} in · $${row.price.outputPerMillion} out` : <Badge tone="warn">No price yet</Badge>),
    },
    { key: "cost", header: "Cost", sortable: true, align: "right", cell: (row) => (row.cost === null ? <span className="ui-muted">Unknown</span> : dollars(row.cost)) },
  ];

  return (
    <>
      <Table
        caption="Token use per model"
        columns={columns}
        rows={rows}
        rowKey={(row) => row.model}
        defaultSort={{ key: "tokensIn", direction: "desc" }}
        empty={<EmptyState compact icon="zap" title="No AI use in this period" description="When a rule needs AI to decide, the model and its tokens appear here." />}
        rowActions={(row) => (
          <Row gap={2} nowrap>
            <Button size="sm" onClick={() => setEditing({ model: row.model, known: true, price: row.price })}>
              {row.price ? "Change price" : "Add price"}
            </Button>
            {row.price && (
              <Button size="sm" variant="ghost" onClick={() => remove(row.model)}>
                Remove
              </Button>
            )}
          </Row>
        )}
      />
      <Row style={{ padding: "var(--s-3) var(--s-4)" }}>
        <Button size="sm" icon="plus" onClick={() => setEditing({ model: "", known: false, price: null })}>
          Add a price for another model
        </Button>
      </Row>
      {editing && <PriceDialog key={editing.model} editing={editing} onClose={() => setEditing(null)} />}
    </>
  );
}
