"use client";

import { useState } from "react";
import { Banner, Button, Card, CodeView, DiffView, DownloadButton, Grid, InlineEdit, Row, SegmentedControl, ShortcutHint, SplitButton, Stack, Stepper, useToast } from "@/components/ui";

const STEPS = [
  { id: "connect", label: "Connect mailbox" },
  { id: "rules", label: "Pick starter rules" },
  { id: "dry", label: "Dry run", description: "Nothing is changed" },
  { id: "on", label: "Turn on" },
];
const PAYLOAD = { event: "message.received", account: "acct_123", message: { id: "msg_9f2", from: "ana@client.test", subject: "Quick question", unread: true, labels: ["Inbox"], size: 18234, thread: null } };
const BEFORE = "When an email is from @shop.test, label it “Receipts” and archive it.\nEvery action waits for your approval.\nNotes: none";
const AFTER = "When an email is from @shop.test or @store.test, label it “Receipts” and archive it.\nIt runs by itself, and each action can be undone.\nNotes: none";

export function ControlsDemo() {
  const toast = useToast();
  const [view, setView] = useState<"list" | "board" | "chart">("list");
  const [step, setStep] = useState("rules");
  const [name, setName] = useState("Receipts");
  const [banner, setBanner] = useState(true);
  return (
    <Stack gap={4}>
      <Grid min={320}>
        <Card title="SegmentedControl, SplitButton, InlineEdit">
          <Stack gap={4}>
            <Row>
              <SegmentedControl label="View" value={view} onChange={setView} options={[{ value: "list", label: "List", icon: "list" }, { value: "board", label: "Board", icon: "grid" }, { value: "chart", label: "Chart", icon: "chart" }]} />
              <SegmentedControl label="View, small" size="sm" value={view} onChange={setView} options={[{ value: "list", label: "List" }, { value: "board", label: "Board" }, { value: "chart", label: "Chart", disabled: true }]} />
            </Row>
            <p className="ui-muted" data-testid="segment-state">View: {view}</p>
            <Row>
              <SplitButton variant="primary" icon="send" menuLabel="More ways to send" onClick={() => toast.success("Sent")} items={[{ label: "Send later…", icon: "clock", onSelect: () => toast({ title: "Send later chosen" }) }, { label: "Save as draft", icon: "edit", onSelect: () => toast({ title: "Draft saved" }) }]}>
                Send
              </SplitButton>
              <SplitButton size="sm" menuLabel="More ways to archive" items={[{ label: "Archive and mark read" }, { label: "Archive everything from this sender" }]}>
                Archive
              </SplitButton>
            </Row>
            <h3>
              <InlineEdit label="Rule name" value={name} maxLength={80} onSave={(next) => (next.toLowerCase() === "taken" ? "You already have a rule with this name." : void setName(next))} />
            </h3>
            <p className="ui-muted" data-testid="inline-state">Saved name: {name}. Try “taken” to see a refused save.</p>
          </Stack>
        </Card>
        <Card title="Stepper, Banner, DownloadButton, ShortcutHint">
          <Stack gap={4}>
            <Stepper label="Set up your mailbox" steps={STEPS} current={step} onStepClick={setStep} />
            <Row>
              <Button size="sm" onClick={() => setStep(STEPS[Math.max(0, STEPS.findIndex((entry) => entry.id === step) - 1)]!.id)}>Back</Button>
              <Button size="sm" variant="primary" onClick={() => setStep(STEPS[Math.min(STEPS.length - 1, STEPS.findIndex((entry) => entry.id === step) + 1)]!.id)}>Next</Button>
              <span className="ui-muted" data-testid="step-state">Current: {step}</span>
            </Row>
            {banner ? (
              <Banner tone="warn" title="Your mailbox is disconnected." actions={<Button size="sm">Reconnect</Button>} onDismiss={() => setBanner(false)} style={{ marginBottom: 0 }}>
                New mail is not being checked.
              </Banner>
            ) : (
              <Row><Button size="sm" onClick={() => setBanner(true)}>Show the banner again</Button></Row>
            )}
            <Row>
              <DownloadButton filename="rules/export: march?.json" type="application/json" content={() => JSON.stringify(PAYLOAD, null, 2)} onDone={(result) => (result.ok ? toast.success("Saved", result.filename) : toast.error("Could not save", result.error))}>
                Download JSON
              </DownloadButton>
              <DownloadButton size="sm" variant="ghost" filename="missing.txt" href="/api/does-not-exist">Failing download</DownloadButton>
            </Row>
            <Row gap={4}>
              <ShortcutHint keys="mod+k">Jump to a screen</ShortcutHint>
              <ShortcutHint keys={["j", "k"]}>Next, previous</ShortcutHint>
              <ShortcutHint keys="shift+a" />
            </Row>
          </Stack>
        </Card>
      </Grid>
      <Grid min={320}>
        <Card title="CodeView" description="Read-only code or data with Copy and a wrap switch.">
          <CodeView title="webhook-payload.json" value={PAYLOAD} lineNumbers actions={<DownloadButton size="sm" variant="ghost" filename="webhook-payload.json" type="application/json" content={() => JSON.stringify(PAYLOAD, null, 2)}>Save</DownloadButton>} />
        </Card>
        <Card title="DiffView" description="mode “lines” for multi-line text, “words” for a sentence.">
          <Stack gap={3}>
            <DiffView before={BEFORE} after={AFTER} beforeLabel="Current rule" afterLabel="Suggested rule" />
            <DiffView mode="words" before="Do reversible things by itself; ask before sending" after="Ask me before every action" />
            <DiffView before="Same text" after="Same text" />
          </Stack>
        </Card>
      </Grid>
    </Stack>
  );
}
