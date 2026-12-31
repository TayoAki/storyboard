"use client";

import { Accordion, Badge, Button, Card, Collapsible, Divider, FilterBar, Grid, Grow, IconButton, PageHeader, Row, SearchInput, Section, Select, Stack, Tabs, Toolbar } from "@/components/ui";

const Box = ({ children }: { children: string }) => <div className="kit-box">{children}</div>;

export function LayoutDemo() {
  return (
    <Stack gap={4}>
      <Grid min={300}>
        <Card title="Card" description="title, description, actions, footer" actions={<IconButton icon="more" label="More" size="sm" />} footer={<Button size="sm">Footer action</Button>}>
          Body content. Without a title or footer a Card is just a padded panel.
        </Card>
        <Stack gap={3}>
          <Card>A plain Card.</Card>
          <Card tone="warn">tone="warn" marks the edge.</Card>
          <Card tone="bad">tone="bad"</Card>
          <Card tone="good">tone="good"</Card>
        </Stack>
      </Grid>
      <Card title="PageHeader and Section" description="Every screen starts with a PageHeader; Sections divide it.">
        <Stack gap={4}>
          <PageHeader
            eyebrow="Rules"
            title="Receipts"
            description="One sentence that says what this screen is for."
            actions={
              <>
                <Button>Dry run</Button>
                <Button variant="primary">Save</Button>
              </>
            }
          />
          <Section title="Section title" description="An optional description." actions={<Button size="sm">Action</Button>}>
            <Box>Section content</Box>
          </Section>
        </Stack>
      </Card>
      <Grid min={300}>
        <Card title="Stack, Row, Grow, Grid, Divider">
          <Stack gap={3}>
            <Stack gap={2}>
              <Box>Stack item</Box>
              <Box>Stack item</Box>
            </Stack>
            <Divider />
            <Row>
              <Box>Row</Box>
              <Grow><Box>Grow takes the rest</Box></Grow>
              <Box>Row</Box>
            </Row>
            <Row justify="between">
              <Box>justify</Box>
              <Box>between</Box>
            </Row>
            <Divider />
            <Grid min={90} gap={2}>
              <Box>Grid</Box>
              <Box>Grid</Box>
              <Box>Grid</Box>
            </Grid>
          </Stack>
        </Card>
        <Card title="Toolbar and FilterBar">
          <Stack gap={4}>
            <Toolbar label="List actions" end={<Button size="sm" variant="primary" icon="plus">New</Button>}>
              <Button size="sm" icon="archive">Archive</Button>
              <Button size="sm" icon="tag">Label</Button>
            </Toolbar>
            <Divider />
            <FilterBar>
              <SearchInput aria-label="Search activity" placeholder="Search activity" />
              <Select aria-label="Status" placeholder="Any status" options={[{ value: "done", label: "Done" }, { value: "failed", label: "Failed" }]} />
              <Button variant="ghost" size="sm">Clear</Button>
            </FilterBar>
          </Stack>
        </Card>
        <Card title="Tabs" description="Arrow keys, Home and End move between tabs.">
          <Tabs
            label="Reply tracking"
            items={[
              { id: "mine", label: <>Needs my reply <Badge tone="warn">3</Badge></>, content: <Box>Emails waiting for you.</Box> },
              { id: "theirs", label: "Waiting on them", content: <Box>Emails you are waiting on.</Box> },
              { id: "done", label: "Done", content: <Box>Finished threads.</Box> },
              { id: "off", label: "Disabled", content: null, disabled: true },
            ]}
          />
        </Card>
        <Card title="Accordion and Collapsible">
          <Stack gap={3}>
            <Accordion
              defaultOpen={["why"]}
              items={[
                { id: "why", title: "Why did this rule match?", content: "The sender matched @stripe.com.", meta: <Badge>fixed condition</Badge> },
                { id: "what", title: "What happened next?", content: "The email was archived and labelled." },
                { id: "undo", title: "Can I undo it?", content: "Yes, from Activity." },
              ]}
            />
            <Collapsible title="Advanced options">Shown only when opened.</Collapsible>
          </Stack>
        </Card>
      </Grid>
    </Stack>
  );
}
