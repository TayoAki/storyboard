"use client";

import { useMemo, useState } from "react";
import { Avatar, Badge, Button, Card, DescriptionList, EmptyState, Grow, Row, ShortcutHint, SplitPanes, Stack, VirtualList } from "@/components/ui";

type Mail = { id: string; from: string; subject: string; day: number };
const SENDERS = ["billing@shop.test", "ana@client.test", "news@weekly.test", "noreply@bank.test", "tom@partner.test", "forms@site.test"];
const SUBJECTS = ["Your receipt", "Quick question about the proposal", "This week in review", "Statement ready", "Re: Thursday", "New website lead"];

export function ListsDemo() {
  const mails = useMemo<Mail[]>(() => Array.from({ length: 5000 }, (_, index) => ({ id: `m${index}`, from: SENDERS[index % SENDERS.length]!, subject: `${SUBJECTS[(index * 5) % SUBJECTS.length]} #${index + 1}`, day: (index % 28) + 1 })), []);
  const [active, setActive] = useState(0);
  const [picked, setPicked] = useState<Set<string>>(() => new Set());
  const [opened, setOpened] = useState<Mail | null>(null);
  const [pane, setPane] = useState("list");
  const [loaded, setLoaded] = useState(0);

  const list = (
    <VirtualList
      label="Messages"
      rows={mails}
      rowKey={(mail) => mail.id}
      rowHeight={56}
      height="100%"
      activeIndex={active}
      onActiveChange={setActive}
      isSelected={(mail) => picked.has(mail.id)}
      onToggleSelect={(mail) => setPicked((current) => {
        const next = new Set(current);
        if (!next.delete(mail.id)) next.add(mail.id);
        return next;
      })}
      onActivate={(mail) => {
        setOpened(mail);
        setPane("reader");
      }}
      onEndReached={() => setLoaded((value) => value + 1)}
      className="kit-flat"
      renderRow={(mail) => (
        <>
          <Avatar name={mail.from} size={28} />
          <Grow>
            <div style={{ fontWeight: 600, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{mail.subject}</div>
            <div className="ui-muted" style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{mail.from}</div>
          </Grow>
          <span className="ui-muted ui-nowrap">{mail.day} Mar</span>
        </>
      )}
    />
  );

  return (
    <Stack gap={4}>
      <Card title="VirtualList" description="5,000 rows; only the ones in view exist in the page. Click in the list, then use the keys.">
        <Stack gap={3}>
          <Row gap={4}>
            <ShortcutHint keys={["ArrowDown", "ArrowUp"]}>move</ShortcutHint>
            <ShortcutHint keys="PageDown">a screenful</ShortcutHint>
            <ShortcutHint keys="End">last</ShortcutHint>
            <ShortcutHint keys="Space">select</ShortcutHint>
            <ShortcutHint keys="Enter">open</ShortcutHint>
          </Row>
          <div data-testid="vlist" style={{ height: 320 }}>
            <VirtualList
              label="Messages"
              rows={mails}
              rowKey={(mail) => mail.id}
              rowHeight={44}
              activeIndex={active}
              onActiveChange={setActive}
              isSelected={(mail) => picked.has(mail.id)}
              onToggleSelect={(mail) => setPicked((current) => {
                const next = new Set(current);
                if (!next.delete(mail.id)) next.add(mail.id);
                return next;
              })}
              onActivate={setOpened}
              renderRow={(mail, { selected }) => (
                <>
                  <Grow style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                    <strong>{mail.subject}</strong> <span className="ui-muted">{mail.from}</span>
                  </Grow>
                  {selected && <Badge tone="good" icon="check">Selected</Badge>}
                </>
              )}
            />
          </div>
          <p className="ui-muted" data-testid="vlist-state">
            Row {active + 1} of {mails.length.toLocaleString("en")} highlighted · {picked.size} selected · opened: {opened?.subject ?? "nothing"}
          </p>
          <div style={{ height: 120 }}>
            <VirtualList label="Empty list" rows={[]} rowKey={() => ""} rowHeight={44} renderRow={() => null} empty={<EmptyState compact title="No messages" description="The empty prop shows instead of the list." />} />
          </div>
        </Stack>
      </Card>
      <Card flush title="SplitPanes" description="List, reader and side panel. Drag a divider, or focus it and use the arrow keys; widths are remembered. Below 760px the panes stack and a back button appears.">
        <div data-testid="panes">
          <SplitPanes
            label="Mail"
            storageKey="kit-demo"
            height={380}
            active={pane}
            onActiveChange={setPane}
            className="kit-flat"
            panes={[
              { id: "list", title: "Messages", size: 300, minSize: 220, maxSize: 480, content: list },
              {
                id: "reader",
                title: "Message",
                content: opened ? (
                  <Stack gap={3} style={{ padding: "var(--s-4)" }}>
                    <h3>{opened.subject}</h3>
                    <span className="ui-muted">From {opened.from} · {opened.day} Mar</span>
                    <p>Hello, this is the body of the message. Pick another row and it changes; on a phone this pane replaces the list.</p>
                    <Row>
                      <Button size="sm" icon="info" onClick={() => setPane("side")}>Details</Button>
                    </Row>
                  </Stack>
                ) : (
                  <EmptyState compact icon="mail" title="Nothing open" description="Choose a message on the left (Enter or a click)." />
                ),
              },
              {
                id: "side",
                title: "Details",
                size: 240,
                minSize: 200,
                maxSize: 360,
                content: (
                  <div style={{ padding: "var(--s-4)" }}>
                    <DescriptionList layout="stacked" items={[{ term: "Sender", detail: opened?.from ?? "–" }, { term: "Rule", detail: "Receipts" }, { term: "Pages asked for", detail: String(loaded) }]} />
                  </div>
                ),
              },
            ]}
          />
        </div>
      </Card>
    </Stack>
  );
}
