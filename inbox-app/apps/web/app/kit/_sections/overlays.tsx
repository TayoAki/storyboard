"use client";

import { useState } from "react";
import { Button, Card, ConfirmDialog, Dialog, Drawer, DropdownMenu, Field, Grid, IconButton, Input, Popover, Row, Select, Stack, Switch, Tooltip, useConfirm, useDisclosure, useHotkeys, useToast, Kbd } from "@/components/ui";

export function OverlaysDemo() {
  const dialog = useDisclosure();
  const large = useDisclosure();
  const drawer = useDisclosure();
  const sheet = useDisclosure();
  const controlled = useDisclosure();
  const confirm = useConfirm();
  const toast = useToast();
  const [count, setCount] = useState(0);
  useHotkeys({ "shift+d": dialog.onOpen, j: () => setCount((value) => value + 1), k: () => setCount((value) => value - 1) });

  return (
    <Grid min={300}>
      <Card title="Dialog and Drawer" description="Focus stays inside, Escape closes, focus returns to the button.">
        <Stack gap={3}>
          <Row>
            <Button onClick={dialog.onOpen}>Open dialog</Button>
            <Button onClick={large.onOpen}>Long dialog</Button>
            <Button onClick={drawer.onOpen}>Open drawer</Button>
            <Button onClick={sheet.onOpen}>Bottom sheet</Button>
          </Row>
          <p className="ui-muted">
            useHotkeys: <Kbd>Shift</Kbd> + <Kbd>D</Kbd> opens the dialog. <Kbd>J</Kbd> and <Kbd>K</Kbd> change this number: <strong data-testid="hotkey-count">{count}</strong>
          </p>
        </Stack>
        <Dialog
          open={dialog.open}
          onClose={dialog.onClose}
          title="Rename rule"
          description="The name is only shown to you."
          footer={
            <>
              <Button onClick={dialog.onClose}>Cancel</Button>
              <Button variant="primary" onClick={dialog.onClose}>Save</Button>
            </>
          }
        >
          <Stack gap={3}>
            <Field label="Rule name">
              <Input defaultValue="Receipts" data-autofocus />
            </Field>
            <Field label="Trust">
              <Select options={[{ value: "a", label: "Suggest only" }, { value: "b", label: "Run reversible actions" }]} />
            </Field>
            <Row>
              <DropdownMenu trigger={<Button iconEnd="chevron-down">Menu inside a dialog</Button>} placement="bottom-start" items={[{ label: "One" }, { label: "Two" }]} />
            </Row>
          </Stack>
        </Dialog>
        <Dialog open={large.open} onClose={large.onClose} title="What this rule did" size="lg" footer={<Button onClick={large.onClose}>Close</Button>}>
          <Stack gap={3}>
            {Array.from({ length: 24 }, (_, index) => (
              <p key={index}>Email {index + 1}: archived and labelled “Receipts”. The body scrolls; the title and buttons stay in place.</p>
            ))}
          </Stack>
        </Dialog>
        <Drawer open={drawer.open} onClose={drawer.onClose} title="Sender details" description="news@brand.test" footer={<Button variant="primary" onClick={drawer.onClose}>Done</Button>}>
          <Stack gap={3}>
            <Switch label="Always archive mail from this sender" />
            <Field label="Note">
              <Input placeholder="Why this sender matters" />
            </Field>
          </Stack>
        </Drawer>
        <Drawer open={sheet.open} onClose={sheet.onClose} side="bottom" title="Quick actions">
          <Row>
            <Button icon="archive" onClick={sheet.onClose}>Archive</Button>
            <Button icon="star" onClick={sheet.onClose}>Star</Button>
          </Row>
        </Drawer>
      </Card>
      <Card title="Confirm" description="useConfirm() replaces window.confirm.">
        <Row>
          <Button
            variant="danger"
            icon="trash"
            onClick={async () => {
              const yes = await confirm({ title: "Delete the rule “Receipts”?", message: "Emails it already handled stay as they are.", confirmLabel: "Delete", danger: true });
              toast({ title: yes ? "Deleted" : "Kept", tone: yes ? "good" : "neutral" });
            }}
          >
            Delete rule
          </Button>
          <Button onClick={async () => toast({ title: (await confirm({ title: "Turn on this rule?", confirmLabel: "Turn on" })) ? "Turned on" : "Left off" })}>Plain confirm</Button>
          <Button onClick={controlled.onOpen}>ConfirmDialog (controlled)</Button>
        </Row>
        <ConfirmDialog open={controlled.open} title="Send 14 emails now?" message="They cannot be unsent." confirmLabel="Send" onConfirm={controlled.onClose} onCancel={controlled.onClose} />
      </Card>
      <Card title="DropdownMenu, Popover, Tooltip">
        <Row>
          <DropdownMenu
            label="Rule actions"
            trigger={<Button iconEnd="chevron-down">Actions</Button>}
            placement="bottom-start"
            items={[
              { label: "Edit", icon: "edit", onSelect: () => toast({ title: "Edit" }) },
              { label: "Duplicate", icon: "copy", onSelect: () => toast({ title: "Duplicate" }) },
              { label: "Open rules", icon: "external", href: "/rules" },
              { label: "Move up", icon: "chevron-up", disabled: true },
              { type: "separator" },
              { label: "Delete", icon: "trash", danger: true, onSelect: () => toast({ title: "Delete" }) },
            ]}
          />
          <DropdownMenu label="More" trigger={<IconButton icon="more" label="More actions" />} items={[{ type: "label", label: "Sort by" }, { label: "Newest", checked: true }, { label: "Oldest", checked: false }]} />
          <Popover label="Filters" trigger={<Button icon="filter">Popover</Button>}>
            {(close) => (
              <Stack gap={3} style={{ width: 240 }}>
                <Field label="From">
                  <Input placeholder="@stripe.com" />
                </Field>
                <Button variant="primary" onClick={close}>Apply</Button>
              </Stack>
            )}
          </Popover>
          <Tooltip content="Runs the rule on your last 50 emails without changing anything">
            <Button>Hover or focus me</Button>
          </Tooltip>
          <Tooltip content="Refresh" placement="bottom">
            <IconButton icon="refresh" label="Refresh" />
          </Tooltip>
        </Row>
      </Card>
    </Grid>
  );
}
