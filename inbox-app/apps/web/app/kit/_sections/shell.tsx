"use client";

import { useState } from "react";
import { AccountChip, Alert, Badge, Button, Card, Field, Grid, Icon, ICON_NAMES, Input, NavList, ProgressBar, Row, Stack, Switch, type ShellBadges, type ShellNavItem } from "@/components/ui";

const GROUPS = ["Mail", "Automation", "Insight", "Setup", "Developer"];
const MANY: ShellNavItem[] = [
  { href: "/", label: "Activity", icon: "activity" },
  { href: "/review", label: "Review queue", icon: "check-circle", badge: "review" },
  { href: "/demo/replies", label: "Needs my reply", icon: "reply", badge: "replies" },
  { href: "/demo/failures", label: "Failures", icon: "alert", badge: "failures" },
  { href: "/demo/inbox", label: "Inbox", group: "Mail", icon: "inbox", badge: "unread" },
  { href: "/demo/senders", label: "Senders and unsubscribe", group: "Mail", icon: "users" },
  { href: "/demo/cleanup", label: "Clean up", group: "Mail", icon: "archive" },
  { href: "/demo/digest", label: "Daily digest", group: "Mail", icon: "calendar" },
  { href: "/rules", label: "Rules", group: "Automation", icon: "filter" },
  { href: "/demo/templates", label: "Rule templates", group: "Automation", icon: "star" },
  { href: "/demo/assistant", label: "Assistant", group: "Automation", icon: "zap" },
  { href: "/demo/evals", label: "Evaluations", group: "Automation", icon: "eye", badge: "evals" },
  { href: "/demo/stats", label: "Statistics", group: "Insight", icon: "chart" },
  { href: "/demo/costs", label: "AI usage and budget", group: "Insight", icon: "key" },
  { href: "/demo/onboarding", label: "Get started", group: "Setup", icon: "home" },
  { href: "/demo/accounts", label: "Mail accounts", group: "Setup", icon: "mail" },
  { href: "/demo/settings", label: "Settings", group: "Setup", icon: "settings" },
  { href: "/demo/privacy", label: "Data and privacy", group: "Setup", icon: "shield" },
  { href: "/demo/api", label: "API keys", group: "Developer", icon: "lock" },
  { href: "/demo/webhooks", label: "Webhooks", group: "Developer", icon: "link" },
  { href: "/sandbox", label: "Sandbox inbox", group: "Developer", icon: "flask" },
  { href: "/kit", label: "UI kit", group: "Developer", icon: "grid" },
];
const BADGES: ShellBadges = {
  review: { count: 3, label: "waiting for your approval", tone: "warn" },
  replies: { count: 12, label: "waiting for your reply", tone: "info" },
  failures: { count: 1, label: "failed", tone: "bad" },
  unread: { count: 128, label: "unread", tone: "info" },
  evals: { count: 2, label: "runs finished", tone: "info" },
};

function NavDemo() {
  const [collapsed, setCollapsed] = useState<string[]>(["Insight"]);
  const toggle = (name: string) => setCollapsed((current) => (current.includes(name) ? current.filter((entry) => entry !== name) : [...current, name]));
  return (
    <Grid min={260}>
      <Card title={`Navigation with ${MANY.length} screens`} description="Headings fold (try Developer: the current screen stays). A folded group shows the total of the counts it hides. Arrow keys move between entries.">
        <div style={{ maxWidth: 248 }} data-testid="kit-nav">
          <NavList items={MANY} groupOrder={GROUPS} pathname="/kit" badges={BADGES} collapsed={collapsed} onToggleGroup={toggle} />
        </div>
      </Card>
      <Card title="Icon rail" description="The same list with icons only. Names show as tooltips and are read by screen readers; counts sit on the icons.">
        <Row align="start" gap={5}>
          <div style={{ width: 48 }} data-testid="kit-rail">
            <NavList items={MANY} groupOrder={GROUPS} pathname="/kit" badges={BADGES} rail />
          </div>
          <Stack gap={3} style={{ flex: "1 1 160px", minWidth: 0 }}>
            <strong>Account slot (default)</strong>
            <AccountChip account={{ email: "you@yourcompany.test", provider: "sandbox" }} />
            <p className="ui-muted">AppShell takes accountMenu and topbarActions: see “Shell” in the README.</p>
          </Stack>
        </Row>
      </Card>
    </Grid>
  );
}

function Sample() {
  const [on, setOn] = useState(true);
  return (
    <Card title="Receipts" description="from @stripe.com · Archive, Label “Receipts”" actions={<Badge tone="good" dot>On</Badge>}>
      <Stack gap={3}>
        <Alert tone="warn" title="2 actions need your approval">Sending is paused until you review them.</Alert>
        <Field label="Forward to" hint="A fixed address you choose.">
          <Input defaultValue="books@yourcompany.com" />
        </Field>
        <Switch checked={on} onChange={(event) => setOn(event.target.checked)} label="Run this rule automatically" />
        <ProgressBar label="Dry run" value={64} />
        <Row>
          <Button variant="primary">Save</Button>
          <Button>Cancel</Button>
          <Button variant="danger">Delete</Button>
          <Badge tone="info">Info</Badge>
          <Badge tone="bad">Failed</Badge>
        </Row>
      </Stack>
    </Card>
  );
}

export function ShellDemo() {
  return (
    <Stack gap={4}>
      <Grid min={300}>
        <div data-theme="light" className="kit-theme">
          <Stack gap={2}>
            <strong>Light</strong>
            <Sample />
          </Stack>
        </div>
        <div data-theme="dark" className="kit-theme">
          <Stack gap={2}>
            <strong>Dark</strong>
            <Sample />
          </Stack>
        </div>
      </Grid>
      <NavDemo />
      <Grid min={260}>
        <Card title="Icons" description={`<Icon name="…" /> · ${ICON_NAMES.length} names`}>
          <ul className="kit-icons">
            {ICON_NAMES.map((name) => (
              <li key={name}>
                <Icon name={name} size={20} />
                <span>{name}</span>
              </li>
            ))}
          </ul>
        </Card>
      </Grid>
    </Stack>
  );
}
