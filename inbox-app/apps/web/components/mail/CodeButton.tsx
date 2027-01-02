"use client";

import { bareCode, signInCode } from "@app/core";
import { useState } from "react";
import { CopyButton, Icon, Row, Tooltip, useToast } from "@/components/ui";

/** In the list: copies the sign-in code without opening the email. */
export function RowCode({ code }: { code: string }) {
  const toast = useToast();
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(bareCode(code));
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      toast.error("Could not copy", `The code is ${code}.`);
    }
  };
  return (
    <Tooltip content="Copy code" decorative>
      <button type="button" tabIndex={-1} className="mail-code" aria-label={`Copy code ${code}`} onClick={(event) => { event.stopPropagation(); void copy(); }}>
        <Icon name={copied ? "check" : "copy"} size={12} /><span aria-live="polite">{copied ? "Copied" : code}</span>
      </button>
    </Tooltip>
  );
}

/** Above an open email: the code, large, with a button. Nothing when the email has none. */
export function CodeBar({ subject, text }: { subject: string; text: string }) {
  const code = signInCode({ subject, text });
  if (!code) return null;
  return (
    <Row gap={3} className="mail-code-bar">
      <span className="ui-muted">Code</span>
      <strong>{code}</strong>
      <CopyButton text={bareCode(code)} label="Copy code" />
    </Row>
  );
}
