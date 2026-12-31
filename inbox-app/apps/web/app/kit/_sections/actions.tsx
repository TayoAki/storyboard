"use client";

import { useState } from "react";
import { Button, ButtonGroup, Card, CopyButton, Grid, IconButton, LinkButton, Row, Stack } from "@/components/ui";

export function ActionsDemo() {
  const [view, setView] = useState("day");
  const [busy, setBusy] = useState(false);
  return (
    <Grid min={300}>
      <Card title="Button" description="variant, size, icon, loading, disabled">
        <Stack gap={3}>
          <Row>
            <Button variant="primary">Primary</Button>
            <Button>Secondary</Button>
            <Button variant="ghost">Ghost</Button>
            <Button variant="danger">Danger</Button>
          </Row>
          <Row>
            <Button size="sm">Small</Button>
            <Button>Medium</Button>
            <Button size="lg">Large</Button>
          </Row>
          <Row>
            <Button icon="plus" variant="primary">New rule</Button>
            <Button iconEnd="arrow-right">Next</Button>
            <Button disabled>Disabled</Button>
            <Button variant="primary" disabled>Disabled</Button>
          </Row>
          <Row>
            <Button
              variant="primary"
              loading={busy}
              onClick={() => {
                setBusy(true);
                setTimeout(() => setBusy(false), 1500);
              }}
            >
              Click to load
            </Button>
            <Button loading>Saving</Button>
          </Row>
          <Button block icon="download">Block button</Button>
        </Stack>
      </Card>
      <Card title="IconButton, ButtonGroup, LinkButton, CopyButton">
        <Stack gap={3}>
          <Row>
            <IconButton icon="edit" label="Edit" />
            <IconButton icon="trash" label="Delete" variant="danger" />
            <IconButton icon="refresh" label="Refresh" variant="secondary" />
            <IconButton icon="more" label="More" size="sm" />
            <IconButton icon="star" label="Star" loading />
          </Row>
          <ButtonGroup label="Period">
            {["day", "week", "month"].map((value) => (
              <Button key={value} aria-pressed={view === value} onClick={() => setView(value)}>
                {value[0]!.toUpperCase() + value.slice(1)}
              </Button>
            ))}
          </ButtonGroup>
          <Row>
            <LinkButton href="/rules" variant="primary" iconEnd="arrow-right">Go to Rules</LinkButton>
            <LinkButton href="https://example.com" target="_blank" rel="noreferrer" iconEnd="external">External</LinkButton>
          </Row>
          <Row>
            <CopyButton text="hook_3f9a2c" />
            <CopyButton text="hook_3f9a2c" label="Copy webhook ID" variant="ghost" />
          </Row>
        </Stack>
      </Card>
    </Grid>
  );
}
