"use client";

import { useState } from "react";
import { Alert, Button, Card, Checkbox, Dialog, DropdownMenu, Field, Grid, Input, Kbd, LineChart, Radio, Row, Select, Stack, Tooltip, useDisclosure, useHotkeys } from "@/components/ui";

const DAYS = Array.from({ length: 30 }, (_, index) => `${index + 1} Mar`);
const LONG = "Label receipts and invoices from every shop I buy from, then archive them once they are a week old";

/** One live check per problem reported after the first wave. Each has a data-testid the browser tests use. */
export function ChecksDemo() {
  const [count, setCount] = useState(0);
  const dialog = useDisclosure();
  useHotkeys({ u: () => setCount((value) => value + 1) });
  return (
    <Stack gap={4}>
      <Alert tone="info" title="What this section is for">
        Each card reproduces a problem the first build wave reported, so a regression is visible here first.
      </Alert>
      <Grid min={300}>
        <Card fill title="Long button labels wrap" description="A label wider than its container wraps inside the button. Pass nowrap to keep one line." footer={<span className="ui-muted">footer A</span>}>
          <div data-testid="check-wrap" style={{ width: 220, maxWidth: "100%", border: "1px dashed var(--field-line)", padding: "var(--s-2)" }}>
            <Stack gap={2}>
              <Button>{LONG}</Button>
              <Button size="sm" icon="plus" variant="primary">{LONG}</Button>
              <Row>
                <Button nowrap>nowrap stays on one line</Button>
              </Row>
            </Stack>
          </div>
        </Card>
        <Card fill title="Card fill" description="These three cards have different amounts of text. With fill, each takes the row's height, so the footers line up." footer={<span className="ui-muted" data-testid="check-fill-foot">footer B</span>}>
          Short body.
        </Card>
        <Card fill title="Card fill, longer" footer={<span className="ui-muted" data-testid="check-fill-foot">footer C</span>}>
          A longer body that runs to several lines, to make this card the tallest in its row. Without fill, the footers of the other two cards would sit higher than this one.
        </Card>
      </Grid>
      <Grid min={300}>
        <Card title="Chart data table stays inside its box" description="Four series over 30 days: the hidden screen-reader table is wide, and must not make the page scroll sideways.">
          <div data-testid="check-chart">
            <LineChart
              label="Emails per day by outcome"
              labels={DAYS}
              series={[
                { name: "Handled automatically", values: DAYS.map((_, index) => 40 + ((index * 7) % 23)) },
                { name: "Needed your approval", values: DAYS.map((_, index) => 12 + ((index * 5) % 11)) },
                { name: "No rule matched", values: DAYS.map((_, index) => 20 + ((index * 3) % 17)) },
                { name: "Failed and retried", values: DAYS.map((_, index) => (index * 2) % 5) },
              ]}
            />
          </div>
        </Card>
        <Card title="Shortcuts keep working after ticking a box" description="Tick the checkbox or pick a radio, then press U. A text box still blocks shortcuts.">
          <Stack gap={3}>
            <Row gap={4}>
              <Checkbox label="Tick me" data-testid="check-hotkey-box" />
              <Radio name="kit-check-radio" label="Or pick me" data-testid="check-hotkey-radio" />
            </Row>
            <Input aria-label="Typing here must not count" placeholder="Typing u here must not count" data-testid="check-hotkey-text" />
            <p className="ui-muted">
              <Kbd>U</Kbd> pressed <strong data-testid="check-hotkey-count">{count}</strong> times.
            </p>
          </Stack>
        </Card>
        <Card title="Select lines up with Input" description="Side by side in a Grid, a text box, a select and a date box share a top edge and a height.">
          <Grid min={120} data-testid="check-align">
            <Field label="Name">
              <Input defaultValue="Receipts" />
            </Field>
            <Field label="Type">
              <Select defaultValue="standard" options={[{ value: "standard", label: "Standard" }, { value: "lead", label: "Lead source" }]} />
            </Field>
            <Field label="From day">
              <Input type="date" />
            </Field>
          </Grid>
        </Card>
        <Card title="Overlays animate out; tooltips work by touch" description="Dialogs, drawers, menus and popovers fade out instead of vanishing (not with reduced motion). On a touch screen, press and hold the button for its hint.">
          <Row>
            <Button onClick={dialog.onOpen} data-testid="check-exit-open">Open, then close</Button>
            <DropdownMenu label="Demo" trigger={<Button iconEnd="chevron-down">Menu</Button>} items={[{ label: "One" }, { label: "Two" }]} />
            <Tooltip content="Runs on your last 50 emails without changing anything">
              <Button data-testid="check-tooltip">Hold me on touch</Button>
            </Tooltip>
          </Row>
          <Dialog open={dialog.open} onClose={dialog.onClose} title="Close me" footer={<Button variant="primary" onClick={dialog.onClose} data-testid="check-exit-close">Close</Button>}>
            Watch the panel sink and fade as it closes.
          </Dialog>
        </Card>
      </Grid>
    </Stack>
  );
}
