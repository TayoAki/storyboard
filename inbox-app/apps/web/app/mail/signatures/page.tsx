import { getDb, listSignatures } from "@app/db";
import Link from "next/link";
import { SetupNav } from "@/components/mail/MailNav";
import { IfMay } from "@/components/mail/Rights";
import { Badge, Card, EmptyState, Grid, LinkButton, PageHeader, Row } from "@/components/ui";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";
export const metadata = { title: "Signatures · Inbox app" };

export default async function SignaturesPage() {
  const account = await currentAccount();
  if (!account) return null;
  const signatures = await listSignatures(getDb(), account.id);
  const add = <IfMay need="mailbox"><LinkButton href="/mail/signatures/new" icon="plus" variant="primary">Add a signature</LinkButton></IfMay>;
  return (
    <>
      <PageHeader eyebrow="Mail" title="Signatures" description="A few lines under the emails written in this mailbox. You can change or drop it for each email." actions={signatures.length > 0 ? add : undefined} />
      <SetupNav />
      {signatures.length === 0 ? <EmptyState icon="edit" title="No signatures yet" description="Add your name, role or phone number once, and choose where it goes." action={add} /> : (
        <Grid min={280} gap={4}>
          {signatures.map((entry) => (
            <Card key={entry.id} title={<Link href={`/mail/signatures/${encodeURIComponent(entry.id)}`}>{entry.name}</Link>} footer={entry.forNew || entry.forReplies ? <Row gap={2}>{entry.forNew && <Badge tone="good">New emails</Badge>}{entry.forReplies && <Badge tone="good">Replies and forwards</Badge>}</Row> : <span className="ui-muted">Only when you choose it</span>}>
              <div style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{entry.body}</div>
            </Card>
          ))}
        </Grid>
      )}
    </>
  );
}
