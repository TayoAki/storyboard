"use client";

import { useState } from "react";
import { Row, SegmentedControl, Stack } from "@/components/ui";
import { FormattedBody } from "./FormattedBody";
import { useMailPrefs } from "./MailPrefs";
import { MessageBody } from "./MessageBody";

/** One email's text, as plain text or formatted, with room for wide layouts. */
export function MessageView({ messageId, text, hasHtml }: { messageId: string; text: string; hasHtml: boolean }) {
  const prefs = useMailPrefs();
  const [shown, setShown] = useState<"plain" | "formatted">(hasHtml ? prefs.bodyFormat : "plain");
  return (
    <Stack gap={4}>
      {hasHtml && <Row><SegmentedControl label="Show the email as" size="sm" value={shown} onChange={setShown} options={[{ value: "plain", label: "Plain text" }, { value: "formatted", label: "Formatted" }]} /></Row>}
      {shown === "formatted" ? <FormattedBody messageId={messageId} height={640} onPlain={() => setShown("plain")} /> : <div style={{ zoom: prefs.textSize / 100 }}><MessageBody body={text} /></div>}
    </Stack>
  );
}
