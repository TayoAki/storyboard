import { API_RATE_LIMIT_PER_MINUTE, getDb, listApiKeys, MAX_API_KEYS } from "@app/db";
import { headers } from "next/headers";
import { HelpLink } from "@/components/help/HelpLink";
import { baseUrlFrom, curlCommand } from "@/components/developers/curl";
import { KeysPanel } from "@/components/developers/KeysPanel";
import { toKeyView } from "@/components/developers/shared";
import { Card, CodeView, Grid, LinkButton, PageHeader, Stack } from "@/components/ui";
import { currentAccount } from "@/lib/account";
import { SCOPE_TEXT } from "@/lib/api-v1/spec/facts";

export const dynamic = "force-dynamic";

export default async function DevelopersPage() {
  const account = await currentAccount();
  if (!account) return null;
  const keys = (await listApiKeys(getDb(), account.id)).map(toKeyView);
  const baseUrl = baseUrlFrom(await headers());
  const scopes = Object.entries(SCOPE_TEXT).map(([value, text]) => ({ value, label: text.label, about: text.about }));

  return (
    <>
      <PageHeader
        title="API"
        description={`Let your own scripts use ${account.email}: read what the app did, manage rules, and work through the review queue. A key can never do more than you can in the app.`}
        actions={<><HelpLink article="api-keys" /><LinkButton href="/developers/docs" icon="list">Documentation</LinkButton></>}
      />
      <Stack gap={6}>
        <KeysPanel keys={keys} scopes={scopes} limit={MAX_API_KEYS} baseUrl={baseUrl} />
        <Grid min={300}>
          <Card fill title="Try it" description="Put your key in INBOX_API_KEY, then:" footer={<LinkButton size="sm" href="/developers/docs" iconEnd="arrow-right">All endpoints</LinkButton>}>
            <CodeView title="List what is waiting for approval" language="text" value={curlCommand({ method: "GET", url: `${baseUrl}/api/v1/review` })} />
          </Card>
          <Card fill title="Good to know">
            <ul style={{ margin: 0, paddingLeft: "var(--s-4)", display: "grid", gap: "var(--s-2)" }}>
              <li>A key is shown once. Only a fingerprint is stored.</li>
              <li>Each key may make {API_RATE_LIMIT_PER_MINUTE} requests a minute.</li>
              <li>Approvals made with a key are marked with its name in the activity timeline.</li>
              <li>The API cannot send email of its own, change who an email goes to, or read your mail.</li>
            </ul>
          </Card>
        </Grid>
      </Stack>
    </>
  );
}
