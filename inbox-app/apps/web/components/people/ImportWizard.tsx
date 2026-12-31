"use client";

import { CSV_LIMITS, guessMapping, IMPORT_TARGETS, parseCsv, type CsvTable } from "@app/core";
import type { ImportCheck } from "@app/db";
import { useRef, useState } from "react";
import { Alert, apiRequest, Button, Card, FormActions, RadioGroup, Row, Select, SimpleTable, Stack, Stepper } from "@/components/ui";
import { plural } from "./format";
import { useSave } from "./useSave";

const WORDS: Record<(typeof IMPORT_TARGETS)[number], string> = { email: "Email address", name: "Full name", first_name: "First name", last_name: "Last name", company: "Company", job_title: "Job title", phone: "Phone", tags: "Tags", note: "Note" };
type Loaded = { filename: string; csv: string; table: Extract<CsvTable, { ok: true }> };

/** Choose a file, say what its columns are, look at what would happen, then bring the people in. */
export function ImportWizard({ fields }: { fields: { id: string; name: string }[] }) {
  const input = useRef<HTMLInputElement>(null);
  const { save, busy, problem } = useSave();
  const [error, setError] = useState<string | null>(null);
  const [file, setFile] = useState<Loaded | null>(null);
  const [mapping, setMapping] = useState<string[]>([]);
  const [existing, setExisting] = useState("fill");
  const [check, setCheck] = useState<ImportCheck | null>(null);
  const [checking, setChecking] = useState(false);
  const step = !file ? "file" : !check ? "columns" : "check";

  const read = async (chosen: File | undefined) => {
    setError(null);
    if (!chosen) return;
    if (chosen.size > CSV_LIMITS.bytes) return setError("The file is too big. Split it into parts of up to 2 MB.");
    const csv = await chosen.text();
    const table = parseCsv(csv);
    if (!table.ok) return setError(table.error);
    setFile({ filename: chosen.name, csv, table });
    setMapping(guessMapping(table.header, fields));
    setCheck(null);
  };
  const body = file && { filename: file.filename, csv: file.csv, mapping, existing };
  const look = async () => {
    setChecking(true);
    const result = await apiRequest<ImportCheck>("/api/people/import", { body: { ...body, check: true } });
    setChecking(false);
    setError(result.error);
    if (result.ok) setCheck(result.data);
  };
  const again = () => { setFile(null); setCheck(null); setError(null); };

  return (
    <Card title="Import from a CSV file" description="Up to 5,000 people at a time. Nothing is sent to anybody.">
      <Stack gap={5}>
        <Stepper label="Import" current={step} steps={[{ id: "file", label: "Choose the file" }, { id: "columns", label: "Say what the columns are" }, { id: "check", label: "Check and import" }]} onStepClick={(id) => (id === "file" ? again() : id === "columns" ? setCheck(null) : undefined)} />
        {error && <Alert tone="bad">{error}</Alert>}
        {step === "file" && (
          <Stack gap={3}>
            <p style={{ margin: 0 }}>The first line must hold the headings, and one column the email address. Every spreadsheet can save as CSV.</p>
            <Row><input ref={input} type="file" accept=".csv,text/csv,text/plain" hidden onChange={(event) => { void read(event.target.files?.[0]); event.target.value = ""; }} /><Button variant="primary" icon="upload" onClick={() => input.current?.click()}>Choose a file</Button></Row>
          </Stack>
        )}
        {file && step === "columns" && (
          <Stack gap={4}>
            <p style={{ margin: 0, overflowWrap: "anywhere" }}><strong>{file.filename}</strong>: {plural(file.table.rows.length, "row")}</p>
            <SimpleTable caption="Columns of the file" columns={[{ header: "Column in the file" }, { header: "First value" }, { header: "What it is" }]} rows={file.table.header.map((title, i) => ({
              key: String(i), cells: [
                <strong key="t">{title || `Column ${i + 1}`}</strong>, <span key="v" className="ui-muted">{(file.table.rows.find((row) => row[i])?.[i] ?? "").slice(0, 60)}</span>,
                <Select key="s" aria-label={`What the column ${title || i + 1} is`} value={mapping[i]} onChange={(event) => setMapping(mapping.map((entry, at) => (at === i ? event.target.value : entry)))} options={[{ value: "", label: "Leave it out" }, ...IMPORT_TARGETS.map((target) => ({ value: target as string, label: WORDS[target] })), ...fields.map((field) => ({ value: `field:${field.id}`, label: field.name }))]} />,
              ],
            }))} />
            <RadioGroup label="People you already have" name="existing" value={existing} onChange={setExisting} options={[{ value: "fill", label: "Fill in only what is empty" }, { value: "replace", label: "Replace with what the file says" }, { value: "skip", label: "Leave them as they are" }]} />
            <FormActions><Button variant="primary" loading={checking} disabled={!mapping.includes("email")} onClick={look}>See what would happen</Button><Button onClick={again}>Another file</Button></FormActions>
            {!mapping.includes("email") && <p className="ui-muted" style={{ margin: 0 }}>Say which column holds the email address to go on.</p>}
          </Stack>
        )}
        {check && (
          <Stack gap={4}>
            <p style={{ margin: 0 }}><strong>{plural(check.fresh, "new person", "new people")}</strong>, {check.known.toLocaleString("en")} you already have, {plural(check.unusable.length, "line")} that cannot be used.</p>
            {check.unusable.length > 0 && <SimpleTable dense caption="Lines that cannot be used" columns={[{ header: "Line" }, { header: "Address" }, { header: "Why" }]} rows={check.unusable.map((row) => ({ key: String(row.line), cells: [row.line, row.email || "–", row.problem] }))} />}
            {check.warnings.length > 0 && <Alert tone="warn" title="Some values do not fit their field and are left out">{check.warnings.slice(0, 5).map((warning) => <div key={`${warning.line}${warning.text}`}>Line {warning.line}: {warning.text}</div>)}{check.warnings.length > 5 && <div>and {check.warnings.length - 5} more</div>}</Alert>}
            <FormActions error={problem?.message}><Button variant="primary" loading={busy} disabled={check.fresh + check.known === 0} onClick={() => save("/api/people/import", { body, done: "Imported", goTo: (data) => `/people/import/${data.id}` })}>Import</Button><Button onClick={() => setCheck(null)}>Back</Button></FormActions>
          </Stack>
        )}
      </Stack>
    </Card>
  );
}
