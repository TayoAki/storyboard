"use client";

import { Button, Dialog, Grid, ShortcutHint } from "@/components/ui";

const GROUPS: { title: string; keys: [string | string[], string][] }[] = [
  { title: "Move around", keys: [[["j", "k"], "Next / previous conversation"], [["Enter", "o"], "Open the highlighted conversation"], ["Escape", "Back to the list, or clear the selection"], ["/", "Search"], ["?", "This list"]] },
  { title: "Change conversations", keys: [["e", "Archive (move back to inbox in Archived)"], ["s", "Star or remove the star"], ["shift+i", "Mark read"], ["shift+u", "Mark unread"], ["l", "Labels"], ["x", "Select or unselect"]] },
  { title: "Write", keys: [["r", "Reply"], ["a", "Reply all"], ["f", "Forward"], ["c", "New message"]] },
];

/** Every keyboard shortcut of the mail screen. Shortcuts are off while typing in a text box. */
export function ShortcutsDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <Dialog open={open} onClose={onClose} title="Keyboard shortcuts" description="They act on the selected conversations, or else the open or highlighted one. They are off while you type in a text box." size="lg" footer={<Button onClick={onClose}>Close</Button>}>
      <Grid min={240} gap={5}>
        {GROUPS.map((group) => (
          <section key={group.title}>
            <h3 style={{ margin: "0 0 var(--s-2)", fontSize: "var(--text-md)" }}>{group.title}</h3>
            <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: "var(--s-2)" }}>
              {group.keys.map(([keys, text]) => (
                <li key={text}><ShortcutHint keys={keys}>{text}</ShortcutHint></li>
              ))}
            </ul>
          </section>
        ))}
      </Grid>
    </Dialog>
  );
}
