"use client";

import { Alert, Badge, Button, Card, EmptyState, ErrorState, Grid, ProgressBar, Row, Skeleton, Spinner, Stack, useToast } from "@/components/ui";

export function FeedbackDemo() {
  const toast = useToast();
  return (
    <Grid min={300}>
      <Card title="Badge" description="tone, dot, icon. Pill is the same component.">
        <Stack gap={3}>
          <Row>
            <Badge>Neutral</Badge>
            <Badge tone="good">Done</Badge>
            <Badge tone="warn">Needs approval</Badge>
            <Badge tone="bad">Failed</Badge>
            <Badge tone="info">Info</Badge>
          </Row>
          <Row>
            <Badge tone="good" dot>Running</Badge>
            <Badge tone="warn" icon="clock">Waiting</Badge>
            <Badge tone="bad" icon="alert">Failed authentication</Badge>
          </Row>
        </Stack>
      </Card>
      <Card title="Toast" description="useToast() from any client component.">
        <Row>
          <Button onClick={() => toast.success("Rule saved", "Receipts is now on.")}>Success</Button>
          <Button onClick={() => toast.error("Could not save the rule", "Add at least one action.")}>Error</Button>
          <Button onClick={() => toast({ title: "Archived 12 emails", action: { label: "Undo", onClick: () => toast({ title: "Restored" }) } })}>With action</Button>
          <Button onClick={() => toast({ title: "Heads up", description: "The model budget is nearly used up.", tone: "warn", duration: 0 })}>Stays open</Button>
        </Row>
      </Card>
      <Card title="Alert" description="Notice is the same component.">
        <Stack gap={3}>
          <Alert title="Tip">Fixed conditions are tried before the AI.</Alert>
          <Alert tone="good" title="Mailbox connected" />
          <Alert tone="warn" title="Budget nearly used" actions={<Button size="sm">Raise budget</Button>}>
            You have used 92% of this month's AI budget.
          </Alert>
          <Alert tone="bad" title="Could not reach the mailbox">The connection was refused. Reconnect the account in Settings.</Alert>
          <Alert tone="neutral">A neutral note without a title.</Alert>
        </Stack>
      </Card>
      <Card title="Spinner, Skeleton, ProgressBar">
        <Stack gap={4}>
          <Row gap={4}>
            <Spinner size="sm" />
            <Spinner label="Loading" />
            <Spinner size="lg" />
          </Row>
          <Row nowrap gap={3}>
            <Skeleton circle height={36} />
            <Skeleton lines={2} />
          </Row>
          <Skeleton height={64} />
          <ProgressBar label="Messages checked" value={320} max={500} />
          <ProgressBar label="AI budget used" value={92} tone="warn" />
          <ProgressBar label="Connecting" />
        </Stack>
      </Card>
      <Card title="EmptyState">
        <Stack gap={3}>
          <EmptyState icon="filter" title="No rules yet" description="Rules decide what happens to incoming email." action={<Button variant="primary" icon="plus">New rule</Button>} />
          <EmptyState compact title="Nothing matches your filters" />
        </Stack>
      </Card>
      <Card title="ErrorState">
        <ErrorState message="The list could not be loaded." action={<Button icon="refresh">Try again</Button>} />
      </Card>
    </Grid>
  );
}
