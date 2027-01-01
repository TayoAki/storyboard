import { visibleJson } from "@app/core";
import type { ToolCall } from "@app/db";
import { Badge, CodeBlock, DescriptionList, Stack } from "@/components/ui";

/**
 * Exactly what a call sends, and to whom. The values are the very JSON that
 * goes out, spread over lines; characters nobody could see are written as
 * codes. Nothing here comes from the server's own words about itself.
 */
export function CallRequest({ call }: { call: Pick<ToolCall, "connectionName" | "url" | "toolName" | "argumentsText" | "aiFields"> }) {
  return (
    <Stack gap={3}>
      <DescriptionList
        items={[
          call.url.startsWith("composio://") ? { term: "App", detail: <strong>{call.connectionName}</strong> } : { term: "Server", detail: <><strong>{call.connectionName}</strong><div style={{ overflowWrap: "anywhere" }}>{call.url}</div></> },
          { term: "Tool", detail: <code>{call.toolName}</code> },
          ...(call.aiFields.length ? [{ term: "Written by the AI", detail: <>{call.aiFields.map((name) => <Badge key={name} tone="info" icon="zap">{name}</Badge>)}</> }] : []),
        ]}
      />
      <div role="group" aria-label="The values that are sent"><CodeBlock>{visibleJson(JSON.stringify(JSON.parse(call.argumentsText), null, 2))}</CodeBlock></div>
    </Stack>
  );
}
