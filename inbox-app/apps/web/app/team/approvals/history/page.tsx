import { getDb, listDecisionRecords, memberName } from "@app/db";
import Link from "next/link";
import { TeamHeader } from "@/components/team/TeamHeader";
import { VIA } from "@/components/team/text";
import { Badge, Button, Card, DateTime, EmptyState, FilterBar, LinkButton, Row, Select, SimpleTable, Stack } from "@/components/ui";
import { describeAction, STATUS_TEXT } from "@/lib/labels";
import { teamPage } from "@/lib/team";

export const dynamic = "force-dynamic";
export const metadata = { title: "Who decided what · Team · Inbox app" };

export default async function ApprovalHistoryPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const page = await teamPage();
  if (!page) return null;
  const query = await searchParams;
  const one = (name: string) => (typeof query[name] === "string" ? (query[name] as string) : "");
  const decision = one("decision") === "approve" || one("decision") === "reject" ? (one("decision") as "approve" | "reject") : undefined;
  const { records, next } = await listDecisionRecords(getDb(), page.account.id, { personId: one("who") || undefined, decision, before: one("before") || null });
  return (
    <>
      <TeamHeader eyebrow="Team · Approvals" title="Who decided what" description="Every approval and rejection by a person since the team screens were added." actions={<LinkButton href="/team/approvals" icon="arrow-left">What is waiting</LinkButton>} />
      <Stack gap={4}>
        <form>
          <FilterBar>
            <div style={{ width: 210, maxWidth: "100%" }}><Select name="who" aria-label="Person" defaultValue={one("who")} options={[{ value: "", label: "Everyone" }, ...page.members.map((person) => ({ value: person.id, label: memberName(person) }))]} /></div>
            <div style={{ width: 210, maxWidth: "100%" }}><Select name="decision" aria-label="Decision" defaultValue={decision ?? ""} options={[{ value: "", label: "Approved and rejected" }, { value: "approve", label: "Approved" }, { value: "reject", label: "Rejected" }]} /></div>
            <Button type="submit">Show</Button>
          </FilterBar>
        </form>
        {records.length === 0 ? <EmptyState icon="list" title="No decisions to show" /> : (
          <Card flush>
            <SimpleTable caption="Decisions" columns={[{ header: "When" }, { header: "Who" }, { header: "Decision" }, { header: "Action" }, { header: "Email" }, { header: "Now" }]}
              rows={records.map((record) => ({ key: record.id, cells: [
                <span key="at" style={{ whiteSpace: "nowrap" }}><DateTime value={record.at} /></span>, record.name,
                <Row key="decision" gap={1} nowrap><Badge tone={record.decision === "approve" ? "good" : "neutral"}>{record.decision === "approve" ? "Approved" : "Rejected"}</Badge>{!record.final && <span className="ui-muted">first of two</span>}{record.via !== "app" && <span className="ui-muted">{VIA[record.via]}</span>}</Row>,
                describeAction(record.type, record.params),
                <Link key="mail" href={`/activity/${encodeURIComponent(record.decisionId)}`}><span style={{ display: "inline-block", minWidth: 160 }}>{record.subject || "(no subject)"}</span></Link>, STATUS_TEXT[record.status] ?? record.status,
              ] }))} />
          </Card>
        )}
        {next && <Row><LinkButton href={`/team/approvals/history?${new URLSearchParams({ who: one("who"), decision: decision ?? "", before: next })}`}>Earlier</LinkButton></Row>}
      </Stack>
    </>
  );
}
