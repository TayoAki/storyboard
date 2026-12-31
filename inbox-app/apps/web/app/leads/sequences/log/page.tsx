import { countSequencesWaiting, getDb, listSequenceSends, SEND_GROUPS, type SendGroup } from "@app/db";
import Link from "next/link";
import { SendBadge } from "@/components/leads/bits";
import { LeadsNav, SequencesNav } from "@/components/leads/LeadsNav";
import { one, type Params } from "@/components/people/filter";
import { dayTime, plural } from "@/components/people/format";
import { pageOf, timezoneOf } from "@/components/people/page-data";
import { ButtonGroup, Card, EmptyState, LinkButton, PageHeader, Pagination, Row, SimpleTable, Stack } from "@/components/ui";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";
const PAGE = 50;
const SHOW: [SendGroup | undefined, string][] = [[undefined, "Everything"], ["sent", "Sent"], ["drafted", "Drafts"], ["problems", "Problems"], ["dropped", "Given up"]];

/** Every email the sequences wrote: sent, left as a draft, or given up, and why. */
export default async function SequenceLogPage({ searchParams }: { searchParams: Promise<Params> }) {
  const account = await currentAccount();
  if (!account) return null;
  const db = getDb();
  const params = await searchParams;
  const wanted = one(params.show);
  const group = wanted && Object.hasOwn(SEND_GROUPS, wanted) ? (wanted as SendGroup) : undefined;
  const page = pageOf(params);
  const [{ sends, total }, waiting, tz] = await Promise.all([listSequenceSends(db, account.id, { group }, { page, pageSize: PAGE }), countSequencesWaiting(db, account.id), timezoneOf(account)]);
  const href = (show?: string, next = 1) => `/leads/sequences/log?${new URLSearchParams({ ...(show ? { show } : {}), ...(next > 1 ? { page: String(next) } : {}) })}`;
  return (
    <>
      <PageHeader title="What was sent" description="Every email your sequences wrote, whether it went out, and if not, why." />
      <LeadsNav />
      <SequencesNav waiting={waiting} />
      <Stack gap={4}>
        <Row><ButtonGroup label="Show">{SHOW.map(([value, label]) => <LinkButton key={label} size="sm" href={href(value)} variant={value === group ? "primary" : "secondary"} aria-current={value === group ? "true" : undefined}>{label}</LinkButton>)}</ButtonGroup></Row>
        <Card flush title={plural(total, "email")} footer={total > PAGE ? <Pagination page={page} pageCount={Math.ceil(total / PAGE)} hrefFor={(next) => href(group, next)} /> : undefined}>
          <SimpleTable caption="Emails of the sequences" columns={[{ header: "Email" }, { header: "To" }, { header: "What became of it" }, { header: "When" }]} empty={<EmptyState compact icon="send" title={group ? "Nothing of this kind" : "Nothing yet"} />}
            rows={sends.map((send) => ({
              key: send.id, cells: [
                <div key="e" style={{ minWidth: 160, overflowWrap: "anywhere" }}><Link href={`/leads/sequences/people/${send.enrollmentId}`}>{send.subject}</Link><div className="ui-muted">{send.sequenceName}, step {send.stepNumber}</div></div>,
                <div key="t" style={{ overflowWrap: "anywhere" }}><Link href={`/people/${send.contactId}`}>{send.name ?? send.to}</Link>{send.name && <div className="ui-muted">{send.to}</div>}</div>,
                <div key="w"><SendBadge send={send} />{(send.error ?? (send.status === "drafted" ? send.modeReason : null)) && <div className="ui-muted" style={{ maxWidth: 320, overflowWrap: "anywhere" }}>{send.error ?? send.modeReason}</div>}</div>,
                <span key="d" style={{ whiteSpace: "nowrap" }}>{dayTime(send.finishedAt ?? send.createdAt, tz)}</span>,
              ],
            }))} />
        </Card>
      </Stack>
    </>
  );
}
