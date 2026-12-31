"use client";

import { TRUST_LEVEL_TEXT, type RuleTemplate } from "@app/core";
import type { ReactNode } from "react";
import { Badge, Card, CodeBlock, Collapsible, Icon, Row, Stack, type IconName, type Tone } from "@/components/ui";

const TRUST_TONE: Record<string, Tone> = { suggest: "info", auto_reversible: "good", auto_all: "warn" };

/** One starter rule: what it catches, what it does, how far it is trusted. `action` is the add button or the "added" state. */
export function TemplateCard({ template, action, showExample = true }: { template: RuleTemplate; action: ReactNode; showExample?: boolean }) {
  const trust = TRUST_LEVEL_TEXT[template.rule.trustLevel];
  return (
    <Card
      title={
        <Row gap={2} nowrap>
          <Icon name={template.icon as IconName} size={18} />
          <span>{template.name}</span>
        </Row>
      }
      footer={
        <Row justify="between" gap={3}>
          <span className="ui-muted">{template.category}</span>
          {action}
        </Row>
      }
      style={{ display: "flex", flexDirection: "column", height: "100%" }}
    >
      <Stack gap={3}>
        <p style={{ margin: 0 }}>{template.description}</p>
        <Row gap={2}>
          <Badge tone={template.decidedBy === "fixed" ? "neutral" : "accent"} icon={template.decidedBy === "fixed" ? "filter" : "zap"}>
            {template.decidedBy === "fixed" ? "Fixed conditions, no AI" : "The AI reads the email"}
          </Badge>
          <Badge tone={TRUST_TONE[template.rule.trustLevel]} icon={template.rule.trustLevel === "auto_all" ? "send" : template.rule.trustLevel === "suggest" ? "help" : "undo"}>
            {trust.label}
          </Badge>
        </Row>
        <div>
          <div className="ui-muted">When</div>
          <div>{template.matches}</div>
        </div>
        <div>
          <div className="ui-muted">Then</div>
          <ul style={{ margin: 0, paddingLeft: "var(--s-4)" }}>
            {template.does.map((step) => (
              <li key={step}>{step}</li>
            ))}
          </ul>
        </div>
        {showExample && (
          <Collapsible title="An email it would catch">
            <Stack gap={2}>
              <div className="ui-muted">
                From {template.example.fromName ? `${template.example.fromName} <${template.example.from}>` : template.example.from}
              </div>
              <strong>{template.example.subject}</strong>
              <CodeBlock>{template.example.body}</CodeBlock>
            </Stack>
          </Collapsible>
        )}
      </Stack>
    </Card>
  );
}
