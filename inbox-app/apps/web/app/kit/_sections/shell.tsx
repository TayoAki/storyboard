"use client";

import { useState } from "react";
import { Alert, Badge, Button, Card, Field, Grid, Icon, ICON_NAMES, Input, NavList, ProgressBar, Row, Stack, Switch, type ShellNavItem } from "@/components/ui";

const MANY: ShellNavItem[] = [
  { href: "/", label: "Activity", icon: "activity" },
  { href: "/review", label: "Review queue", icon: "check-circle" },
  { href: "/rules", label: "Rules", icon: "filter" },
  { href: "/demo/replies", label: "Needs my reply", group: "Mail", icon: "reply" },
  { href: "/demo/waiting", label: "Waiting on them", group: "Mail", icon: "clock" },
  { href: "/demo/senders", label: "Senders and unsubscribe", group: "Mail", icon: "users" },
  { href: "/demo/leads", label: "Leads", group: "Mail", icon: "zap" },
  { href: "/demo/digest", label: "Daily digest", group: "Mail", icon: "calendar" },
  { href: "/demo/stats", label: "Statistics", group: "Insight", icon: "chart" },
  { href: "/demo/costs", label: "AI usage and budget", group: "Insight", icon: "key" },
  { href: "/demo/onboarding", label: "Get started", group: "Setup", icon: "home" },
  { href: "/demo/accounts", label: "Mail accounts", group: "Setup", icon: "mail" },
  { href: "/demo/settings", label: "Settings", group: "Setup", icon: "settings" },
  { href: "/demo/privacy", label: "Data and privacy", group: "Setup", icon: "shield" },
  { href: "/sandbox", label: "Sandbox inbox", group: "Developer", icon: "flask" },
  { href: "/kit", label: "UI kit", group: "Developer", icon: "grid" },
];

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
      <Grid min={260}>
        <Card title="Navigation with 16 screens" description="Screens without a group come first; groups appear in the order they are first used in lib/nav.ts.">
          <div style={{ maxWidth: 248 }}>
            <NavList items={MANY} pathname="/kit" />
          </div>
        </Card>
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
