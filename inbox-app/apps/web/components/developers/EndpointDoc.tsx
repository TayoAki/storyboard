import { Badge, Card, CodeView, Collapsible, Row, SimpleTable, Stack } from "@/components/ui";
import type { Operation } from "@/lib/api-v1/spec";
import { errorCodesOf } from "@/lib/api-v1/spec";
import { SCOPE_TEXT } from "@/lib/api-v1/spec/facts";
import { curlCommand } from "./curl";

type Json = Record<string, any>;

const METHOD_TONE = { get: "info", post: "good", put: "accent", patch: "accent", delete: "bad" } as const;
const SAMPLE_ID: Record<string, string> = { Rules: "rule_123", Activity: "dec_123", "Review queue": "act_123" };
const SAMPLE_QUERY: Record<string, string> = { listActivity: "?status=awaiting_approval&limit=10", listRules: "?limit=25", getInsights: "?days=7", listSenders: "?status=new" };

/** Replaces every $ref with the schema it names, so the reader sees one whole shape. */
export function inline(schemas: Record<string, Json>, node: unknown): unknown {
  if (Array.isArray(node)) return node.map((item) => inline(schemas, item));
  if (!node || typeof node !== "object") return node;
  const record = node as Json;
  if (typeof record.$ref === "string") return inline(schemas, schemas[record.$ref.split("/").pop()!] ?? {});
  return Object.fromEntries(Object.entries(record).map(([name, value]) => [name, inline(schemas, value)]));
}

const typeText = (schema: Json): string => (schema.enum ? schema.enum.map((value: unknown) => String(value)).join(" | ") : Array.isArray(schema.type) ? schema.type.join(" or ") : (schema.type ?? "text"));

/** One operation of the API: what it does, what it needs, a command to copy, and the shape of the answer. */
export function EndpointDoc({ operation, baseUrl, schemas }: { operation: Operation; baseUrl: string; schemas: Record<string, Json> }) {
  const write = operation.method !== "get";
  const path = operation.path.replace("{id}", SAMPLE_ID[operation.tag] ?? "id");
  const url = `${baseUrl}/api/v1${path}${SAMPLE_QUERY[operation.id] ?? ""}`;
  const query = (operation.query ?? []) as Json[];
  const errors = errorCodesOf(operation).filter((code) => operation.errors.includes(code));

  return (
    <Card as="article">
      <Stack gap={3}>
        <Row gap={2} align="center">
          <Badge tone={METHOD_TONE[operation.method]}>{operation.method.toUpperCase()}</Badge>
          <code style={{ overflowWrap: "anywhere", fontWeight: 600 }}>/api/v1{operation.path}</code>
          {operation.scope ? <Badge icon="key">Needs: {SCOPE_TEXT[operation.scope].label}</Badge> : <Badge>No key needed</Badge>}
        </Row>
        <div>
          <h3 id={operation.id} style={{ margin: 0, fontSize: "var(--text-md, 1rem)" }}>{operation.summary}</h3>
          {operation.description && <p className="ui-muted" style={{ margin: "var(--s-1) 0 0" }}>{operation.description}</p>}
        </div>

        {query.length > 0 && (
          <SimpleTable
            caption={`Query parameters of ${operation.summary}`}
            dense
            columns={[{ header: "Parameter" }, { header: "Value" }, { header: "What it does" }]}
            rows={query.map((parameter) => ({ key: parameter.name, cells: [<code key="n">{parameter.name}</code>, <span key="t" className="ui-muted" style={{ overflowWrap: "anywhere" }}>{typeText(parameter.schema)}</span>, parameter.description] }))}
          />
        )}

        <CodeView title="Request" language="text" value={curlCommand({ method: operation.method.toUpperCase(), url, body: operation.body?.example, idempotent: write && operation.scope !== null })} />

        {operation.body && (
          <Collapsible title={operation.body.required ? "Body" : "Body (optional)"}>
            <CodeView title="Shape of the body (JSON Schema)" value={inline(schemas, operation.body.schema)} maxHeight={320} />
          </Collapsible>
        )}
        <Collapsible title={`Answer: ${operation.success.status} ${operation.success.description}`}>
          <CodeView title="Shape of the answer (JSON Schema)" value={inline(schemas, operation.success.schema)} maxHeight={320} />
        </Collapsible>
        {errors.length > 0 && (
          <p className="ui-muted" style={{ margin: 0 }}>
            Its own errors: {errors.map((code, index) => <span key={code}>{index > 0 && ", "}<code>{code}</code></span>)}. Every request can also fail with the general ones listed under Errors.
          </p>
        )}
      </Stack>
    </Card>
  );
}
