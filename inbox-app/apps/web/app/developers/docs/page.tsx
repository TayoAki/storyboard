import { headers } from "next/headers";
import { baseUrlFrom, curlCommand } from "@/components/developers/curl";
import { EndpointDoc } from "@/components/developers/EndpointDoc";
import { Badge, Card, CodeView, DescriptionList, DownloadButton, LinkButton, PageHeader, Row, Section, SimpleTable, Stack } from "@/components/ui";
import { API_ERRORS } from "@/lib/api-v1/errors";
import { buildOpenApi, OPERATIONS } from "@/lib/api-v1/spec";
import { GUIDE, LIMITS, OUT_OF_SCOPE, SCOPE_TEXT } from "@/lib/api-v1/spec/facts";

export const dynamic = "force-dynamic";

const anchor = (tag: string) => tag.toLowerCase().replace(/\W+/g, "-");
const ERROR_EXAMPLE = { error: { code: "validation_failed", message: "Give the rule a name.", requestId: "req_2f1c…", issues: [{ path: "name", message: "Give the rule a name." }] } };

/** The documentation, drawn from the same OpenAPI document the server publishes, so the two cannot drift apart. */
export default async function ApiDocsPage() {
  const baseUrl = baseUrlFrom(await headers());
  const spec = buildOpenApi() as { components: { schemas: Record<string, Record<string, unknown>> }; info: { version: string } };
  const tags = [...new Set(OPERATIONS.map((operation) => operation.tag))];

  return (
    <>
      <PageHeader
        eyebrow={`Version ${spec.info.version}`}
        title="API documentation"
        description="Everything the developer API can do, with commands you can paste. The examples already use this site's address."
        actions={
          <>
            <DownloadButton filename="inbox-api-openapi.json" href="/api/v1/openapi.json">OpenAPI file</DownloadButton>
            <LinkButton href="/developers" icon="key">Your keys</LinkButton>
          </>
        }
      />
      <Stack gap={7}>
        <nav aria-label="On this page">
          <Row gap={2}>
            {[["start", "Getting started"], ...tags.map((tag) => [anchor(tag), tag]), ["errors", "Errors"], ["limits", "Limits"], ["not-included", "What it cannot do"]].map(([id, label]) => (
              <LinkButton key={id} size="sm" variant="ghost" href={`#${id}`}>{label}</LinkButton>
            ))}
          </Row>
        </nav>

        <Section id="start" title="Getting started">
          <Stack gap={4}>
            <Card>
              <ol style={{ margin: 0, paddingLeft: "var(--s-5)", display: "grid", gap: "var(--s-2)" }}>
                {GUIDE.map((step) => <li key={step}>{step}</li>)}
              </ol>
            </Card>
            <CodeView title="Your first request" language="text" value={`export INBOX_API_KEY='paste your key here'\n\n${curlCommand({ method: "GET", url: `${baseUrl}/api/v1/account` })}`} />
            <SimpleTable
              caption="What a key may do"
              columns={[{ header: "A key that may" }, { header: "Scope" }, { header: "Can" }]}
              rows={Object.entries(SCOPE_TEXT).map(([scope, text]) => ({ key: scope, cells: [text.label, <code key="s">{scope}</code>, text.about] }))}
            />
          </Stack>
        </Section>

        {tags.map((tag) => (
          <Section key={tag} id={anchor(tag)} title={tag}>
            <Stack gap={4}>
              {OPERATIONS.filter((operation) => operation.tag === tag).map((operation) => (
                <EndpointDoc key={operation.id} operation={operation} baseUrl={baseUrl} schemas={spec.components.schemas} />
              ))}
            </Stack>
          </Section>
        ))}

        <Section id="errors" title="Errors" description="Every error has the same shape. Use the code in your program; the message is for people.">
          <Stack gap={4}>
            <CodeView title="An error" value={ERROR_EXAMPLE} />
            <SimpleTable
              caption="Error codes"
              dense
              columns={[{ header: "Code" }, { header: "Status" }, { header: "What happened" }]}
              rows={Object.entries(API_ERRORS).map(([code, entry]) => ({ key: code, cells: [<code key="c" style={{ overflowWrap: "anywhere" }}>{code}</code>, <Badge key="s" tone={entry.status >= 500 ? "bad" : "warn"}>{entry.status}</Badge>, entry.about] }))}
            />
          </Stack>
        </Section>

        <Section id="limits" title="Limits">
          <Card><DescriptionList items={LIMITS.map((limit) => ({ term: limit.name, detail: limit.value }))} /></Card>
        </Section>

        <Section id="not-included" title="What it cannot do" description="Left out on purpose, so a key can never do more than the app lets you do by hand.">
          <Card><DescriptionList layout="stacked" items={OUT_OF_SCOPE.map((item) => ({ term: item.title, detail: item.why }))} /></Card>
        </Section>
      </Stack>
    </>
  );
}
