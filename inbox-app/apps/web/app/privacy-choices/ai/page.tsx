import { AI_NOT_LISTED, AI_USES, aiSeenTotals, getDb, listAiSeen, type AiUse } from "@app/db";
import Link from "next/link";
import { HelpLink } from "@/components/help/HelpLink";
import { PrivacyHeader } from "@/components/security/Headers";
import { AI_USE_ORDER, plural } from "@/components/security/words";
import { Alert, Button, Card, DateTime, EmptyState, Field, Grow, Input, LinkButton, Pagination, Row, Section, Select, SimpleTable, Stack } from "@/components/ui";
import { currentMember } from "@/lib/account";

export const dynamic = "force-dynamic";
export const metadata = { title: "What the AI has seen · Privacy choices · Inbox app" };
const PAGE = 40;

export default async function AiSeenPage({ searchParams }: { searchParams: Promise<{ page?: string; use?: string; q?: string }> }) {
  const member = await currentMember();
  const header = <PrivacyHeader title="What the AI has seen" description="Which emails went to an AI model, when, and what part of them. Rules with fixed conditions need no AI and are not listed." actions={<HelpLink article="retention-and-ai-record" />} />;
  if (!member) return <>{header}<EmptyState icon="inbox" title="No mailbox yet" action={<LinkButton href="/accounts">Add a mailbox</LinkButton>} /></>;
  const query = await searchParams;
  const page = Math.max(1, Math.min(10_000, Number(query.page) || 1));
  const use = AI_USE_ORDER.includes(query.use as AiUse) ? (query.use as AiUse) : undefined;
  const search = (query.q ?? "").slice(0, 200);
  const db = getDb();
  const [totals, { rows, total }] = await Promise.all([aiSeenTotals(db, member.account.id), listAiSeen(db, member.account.id, { use, search, limit: PAGE, offset: (page - 1) * PAGE })]);
  const href = (to: number) => `/privacy-choices/ai?${new URLSearchParams({ ...(use ? { use } : {}), ...(search ? { q: search } : {}), page: String(to) })}`;
  return (
    <>
      {header}
      <Stack gap={6}>
        <Card title="Emails" footer={<Pagination page={page} pageCount={Math.max(1, Math.ceil(total / PAGE))} hrefFor={href} summary={plural(total, "entry", "entries")} />}>
          <Stack gap={4}>
            <form method="get">
              <Row align="end" gap={3}>
                <Grow style={{ flexBasis: 200 }}><Field label="Sender or subject"><Input name="q" type="search" defaultValue={search} /></Field></Grow>
                <Field label="Purpose"><Select name="use" defaultValue={use ?? ""} options={[{ value: "", label: "Any" }, ...AI_USE_ORDER.map((value) => ({ value, label: AI_USES[value].title }))]} /></Field>
                <Button type="submit" icon="search">Find</Button>
              </Row>
            </form>
            {rows.length === 0 ? <EmptyState compact icon="eye" title={search || use ? "No email fits" : "No email has gone to an AI model"} description={search || use ? undefined : "When a rule needs AI to decide, the email appears here."} /> : (
              <SimpleTable caption="Emails sent to an AI model" columns={[{ header: "Email" }, { header: "Purpose" }, { header: "Model" }, { header: "When" }]} rows={rows.map((row) => ({
                key: `${row.use}-${row.ref}`,
                cells: [
                  <div key="email" style={{ overflowWrap: "anywhere" }}>{row.messageId ? <Link href={`/privacy-choices/ai/${encodeURIComponent(row.messageId)}`}>{row.subject || "(no subject)"}</Link> : row.subject || "(no subject)"}<div className="ui-muted">{row.from}</div></div>,
                  AI_USES[row.use].title, <code key="model" style={{ overflowWrap: "anywhere" }}>{row.model}</code>, <DateTime key="at" value={row.at} />,
                ],
              }))} />
            )}
          </Stack>
        </Card>
        <Section title="By purpose" description="What each kind of request contains.">
          <Card flush>
            <SimpleTable caption="What each kind of request contains" columns={[{ header: "Purpose" }, { header: "What is sent" }, { header: "On record" }]} rows={(Object.keys(AI_USES) as AiUse[]).map((key) => {
              const used = totals.filter((row) => row.use === key);
              return { key, cells: [<strong key="use">{AI_USES[key].title}</strong>, AI_USES[key].sent, used.length ? <div key="models">{used.map((row) => <div key={row.model}><code style={{ overflowWrap: "anywhere" }}>{row.model}</code>: {plural(row.calls, "time")}, last on <DateTime value={row.last} dateOnly /></div>)}</div> : <span key="none" className="ui-muted">Nothing</span>] };
            })} />
          </Card>
        </Section>
        <Alert tone="info" title="What this list cannot show">{AI_NOT_LISTED} Entries go when the record they belong to is deleted or removed for its age. What the model’s maker keeps is up to them.</Alert>
      </Stack>
    </>
  );
}
