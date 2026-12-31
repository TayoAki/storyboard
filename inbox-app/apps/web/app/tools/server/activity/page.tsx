import { getDb, listProposals, listServerRequests } from "@app/db";
import Link from "next/link";
import { StatusBadge } from "@/components/activity/shared";
import { senderText, subjectText, TheirWords, took, When, Wrap } from "@/components/tools/status";
import { Card, EmptyState, LinkButton, PageHeader, Section, SimpleTable, Stack } from "@/components/ui";
import { currentAccount } from "@/lib/account";
import { describeAction } from "@/lib/labels";

export const dynamic = "force-dynamic";
export const metadata = { title: "What other AI tools did · Inbox app" };

const ASKED: Record<string, string> = { "mcp:initialize": "Said hello", "mcp:discover": "Asked what is on offer", "mcp:tools/list": "Listed the tools", "mcp:ping": "Checked the connection" };
const asked = (what: string | null) => (what?.startsWith("tool:") ? `Used ${what.slice(5)}` : (ASKED[what ?? ""] ?? "Something it could not have"));

export default async function ServerActivityPage() {
  const account = await currentAccount();
  if (!account) return null;
  const [proposals, requests] = await Promise.all([listProposals(getDb(), account.id), listServerRequests(getDb(), account.id)]);
  return (
    <>
      <PageHeader eyebrow={<Link href="/tools/server">Use from other AI tools</Link>} title="What they asked for" description="Proposals from other AI tools and what you decided, and every request they made." actions={<LinkButton href="/review">Review queue</LinkButton>} />
      <Stack gap={5}>
        <Section title="Proposals" description="The reason is the other tool’s own sentence.">
          <Card flush>
            <SimpleTable
              caption="Proposals"
              columns={[{ header: "Proposed" }, { header: "For" }, { header: "Its reason" }, { header: "State" }, { header: "When" }]}
              rows={proposals.map((entry) => ({
                key: entry.id,
                cells: [
                  <Wrap key="a">{describeAction(entry.action, entry.params)}<div className="ui-muted">{entry.keyName}</div></Wrap>,
                  <Wrap key="f"><Link href={`/activity/${entry.decisionId}`}>{subjectText(entry.subject)}</Link><div className="ui-muted">{senderText(entry.from)}</div></Wrap>,
                  <Wrap key="w" min={200}><TheirWords>{entry.why}</TheirWords></Wrap>, <StatusBadge key="s" status={entry.status} />, <When key="t" at={entry.createdAt} />,
                ],
              }))}
              empty={<EmptyState compact icon="zap" title="No proposals yet" description="They appear when a key that may propose has an idea." />}
            />
          </Card>
        </Section>
        <Section title="Requests" description="The last 100, kept for 30 days. Only which tool was used is noted, not what was asked or answered.">
          <Card flush>
            <SimpleTable
              caption="Requests from other AI tools"
              columns={[{ header: "What" }, { header: "Key" }, { header: "Result" }, { header: "When" }, { header: "Took", align: "right" }]}
              rows={requests.map((entry) => ({ key: entry.id, cells: [asked(entry.what), entry.keyName, entry.error ? `Refused (${entry.error.replaceAll("_", " ")})` : "Answered", <When key="t" at={entry.createdAt} />, took(entry.durationMs)] }))}
              empty={<EmptyState compact icon="list" title="No requests yet" />}
            />
          </Card>
        </Section>
      </Stack>
    </>
  );
}
