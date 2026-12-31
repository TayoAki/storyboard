import type { EvalCaseFilter, EvalCaseRow } from "@app/db";
import Link from "next/link";
import { Badge, Card, EmptyState, LinkButton, Pagination, Row, SimpleTable, Stack } from "@/components/ui";
import { language, shownFlags, verdict, words } from "./format";

export const CASE_FILTERS: { value: EvalCaseFilter; label: string }[] = [
  { value: "failing", label: "Needs a look" },
  { value: "wrong-action", label: "Wrong action" },
  { value: "errors", label: "Errors" },
  { value: "all", label: "All" },
];
const PER_PAGE = 40;
const clip = (text: string, max = 160) => (text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text);

export function CasesTable({ runId, rows, filter, page }: { runId: string; rows: EvalCaseRow[]; filter: EvalCaseFilter; page: number }) {
  const pages = Math.max(1, Math.ceil(rows.length / PER_PAGE));
  const current = Math.min(page, pages);
  const href = (show: EvalCaseFilter, at = 1) => `/evals/${runId}?show=${show}${at > 1 ? `&page=${at}` : ""}#cases`;
  return (
    <Stack>
      <Row>{CASE_FILTERS.map((item) => <LinkButton key={item.value} size="sm" href={href(item.value)} variant={item.value === filter ? "primary" : "secondary"} aria-current={item.value === filter ? "true" : undefined}>{item.label}</LinkButton>)}</Row>
      <Card flush footer={<Pagination page={current} pageCount={pages} hrefFor={(at) => href(filter, at)} summary={`${rows.length} ${rows.length === 1 ? "case" : "cases"}`} />}>
        <SimpleTable
          caption="Cases of this run" columns={[{ header: "Case", width: "34%" }, { header: "Result" }, { header: "Should be" }, { header: "Was" }]}
          empty={<EmptyState compact title={filter === "all" ? "No cases yet" : "Nothing here"} description={filter === "all" ? undefined : "No case in this run matches this filter."} />}
          rows={rows.slice((current - 1) * PER_PAGE, current * PER_PAGE).map((row) => {
            const result = verdict(row);
            return {
              key: row.caseId,
              cells: [
                <span key="case" style={{ overflowWrap: "anywhere" }}><Link href={`/evals/${runId}/cases/${row.caseId}`}><strong>{row.email.subject || row.caseId}</strong></Link><div className="ui-muted">{row.caseId} · {words(row.category)} · {language(row.language)}</div></span>,
                <Row key="result" gap={1}><Badge tone={result.tone}>{result.label}</Badge>{shownFlags(row.flags).filter((flag) => flag.tone !== "neutral" && flag.tone !== "info" && flag.key !== "wrong-action" && flag.key !== "error").map((flag) => <Badge key={flag.key} tone={flag.tone}>{flag.label}</Badge>)}</Row>,
                clip(row.expected), clip(row.error ?? row.actual),
              ],
            };
          })}
        />
      </Card>
    </Stack>
  );
}
