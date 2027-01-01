"use client";

import { Button, Dialog, Grid, LinkButton, ShortcutHint } from "@/components/ui";
import { useMailPrefs } from "./MailPrefs";
import { FIXED_SHORTCUTS, resolveKeys, SHORTCUT_GROUPS, SHORTCUTS } from "./shortcuts";

/** Every keyboard shortcut of the mail screen, with the user's own keys. Shortcuts are off while typing in a text box. */
export function ShortcutsDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { shortcuts, shortcutsOn } = useMailPrefs();
  const keys = resolveKeys(shortcuts);
  return (
    <Dialog
      open={open} onClose={onClose} title="Keyboard shortcuts" size="lg"
      description={shortcutsOn ? "They act on the selected conversations, or else the open or highlighted one. They are off while you type in a text box." : "Shortcuts are switched off in your mail settings. Only Enter and Esc work."}
      footer={<><LinkButton href="/mail/settings/shortcuts">Change the keys</LinkButton><Button onClick={onClose}>Close</Button></>}
    >
      <Grid min={240} gap={5}>
        {SHORTCUT_GROUPS.map((group) => (
          <section key={group}>
            <h3 style={{ margin: "0 0 var(--s-2)", fontSize: "var(--text-md)" }}>{group}</h3>
            <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: "var(--s-2)" }}>
              {SHORTCUTS.filter((entry) => entry.group === group).map((entry) => (
                <li key={entry.id}><ShortcutHint keys={entry.id === "open" ? ["Enter", keys.open] : keys[entry.id]}>{entry.label}</ShortcutHint></li>
              ))}
              {FIXED_SHORTCUTS.filter((entry) => entry.group === group).map((entry) => <li key={entry.label}><ShortcutHint keys={entry.keys}>{entry.label}</ShortcutHint></li>)}
            </ul>
          </section>
        ))}
      </Grid>
    </Dialog>
  );
}
