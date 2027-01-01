"use client";

import { useRouter } from "next/navigation";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { Dialog, Icon, Input, Kbd, NavCount, Stack, useHotkeys, useShell, type IconName, type ShellBadge, type ShellNavItem } from "@/components/ui";
import { currentPageCommands, OPEN_PALETTE } from "./page-commands";
import "@/components/activity/activity.css";

type Command = { id: string; group: string; label: string; icon: IconName; keywords?: string; badge?: ShellBadge; hint?: string; run: () => void };

function setTheme(choice: "light" | "dark" | "system") {
  try {
    if (choice === "system") {
      document.documentElement.removeAttribute("data-theme");
      localStorage.removeItem("theme");
    } else {
      document.documentElement.setAttribute("data-theme", choice);
      localStorage.setItem("theme", choice);
    }
  } catch {
    // Storage can be blocked; the theme still applies for this visit.
  }
  window.dispatchEvent(new Event("ui-theme"));
}

const SHORTCUTS: { title: string; keys: [string[], string][] }[] = [
  {
    title: "Everywhere",
    keys: [
      [["Ctrl", "K"], "Jump to a screen or run an action (⌘K on a Mac)"],
      [["?"], "Show this list"],
      [["Esc"], "Close a dialog or menu"],
    ],
  },
  {
    title: "Review queue",
    keys: [
      [["j"], "Next item"],
      [["k"], "Previous item"],
      [["a"], "Approve the highlighted item (emails ask once more before sending)"],
      [["r"], "Reject the highlighted item"],
      [["e"], "Edit the text before approving"],
      [["x"], "Select or unselect the highlighted item"],
      [["Shift", "A"], "Approve everything selected"],
      [["Shift", "R"], "Reject everything selected"],
      [["Esc"], "Clear the selection"],
    ],
  },
];

/**
 * Ctrl/Cmd+K opens a list of every screen and common actions; "?" shows the
 * keyboard shortcuts. The button in the top bar (JumpButton) opens the same list, so
 * it works without a keyboard. A screen adds its own actions with
 * usePageCommands; they come first.
 */
export function CommandPalette({ nav }: { nav: ShellNavItem[] }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [help, setHelp] = useState(false);
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(0);
  // The same counters as the sidebar (lib/nav-badges.ts), from the shell.
  const { badges, refreshBadges } = useShell();
  const listId = useId();
  const list = useRef<HTMLUListElement>(null);

  const show = () => {
    setQuery("");
    setIndex(0);
    setOpen(true);
  };
  useHotkeys(
    {
      "mod+k": () => {
        if (open) setOpen(false);
        // Do not stack on top of another dialog the user is in the middle of.
        else if (!document.querySelector('.ui-overlay:not([data-state="closing"])')) show();
      },
    },
    { allowInInputs: true, allowInDialogs: true },
  );
  useHotkeys({ "?": () => (currentPageCommands()?.help ?? (() => setHelp(true)))() });
  const showNow = useRef(show);
  showNow.current = show;
  useEffect(() => {
    const onOpen = () => showNow.current();
    window.addEventListener(OPEN_PALETTE, onOpen);
    return () => window.removeEventListener(OPEN_PALETTE, onOpen);
  }, []);

  // Fresh numbers each time the list opens.
  useEffect(() => {
    if (open) refreshBadges();
  }, [open, refreshBadges]);

  const commands = useMemo(() => {
    const go = (href: string) => () => router.push(href);
    const today = () => {
      const day = new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
      router.push(`/activity?from=${day}&to=${day}&tz=${encodeURIComponent(Intl.DateTimeFormat().resolvedOptions().timeZone)}`);
    };
    // What can be done right here comes first.
    const here = open ? currentPageCommands() : null;
    const result: Command[] = (here?.commands ?? []).map((command) => ({ id: `here:${command.id}`, group: here!.title, label: command.label, icon: "zap" as const, hint: command.hint, keywords: "here mail email", run: command.run }));
    const screens: Command[] = nav.map((item) => ({
      id: `nav:${item.href}`, group: "Go to", label: item.label, icon: item.icon ?? "dot", keywords: `${item.group ?? ""} open go`,
      badge: item.badge ? badges[item.badge] : undefined,
      run: go(item.href),
    }));
    result.push(...screens);
    const text = query.trim();
    if (text) {
      result.unshift({ id: "search", group: "Search", label: `Search activity for “${text}”`, icon: "search", keywords: text, run: go(`/activity?q=${encodeURIComponent(text)}`) });
    }
    result.push(
      { id: "act:today", group: "Activity", label: "Show today's activity", icon: "calendar", keywords: "filter date", run: today },
      { id: "act:undo", group: "Activity", label: "Show emails with something I can undo", icon: "undo", keywords: "filter reverse undoable", run: go("/activity?undoable=1") },
      { id: "act:failed", group: "Activity", label: "Show emails where something failed", icon: "x-circle", keywords: "filter errors", run: go("/activity?status=failed") },
      { id: "act:waiting", group: "Activity", label: "Show emails waiting for approval", icon: "clock", keywords: "filter pending review", run: go("/activity?status=awaiting_approval") },
      { id: "act:ai", group: "Activity", label: "Show emails the AI decided", icon: "zap", keywords: "filter model", run: go("/activity?source=model") },
      { id: "act:nomatch", group: "Activity", label: "Show emails no rule matched", icon: "filter", keywords: "filter unmatched", run: go("/activity?status=no_match") },
      { id: "help", group: "Help", label: "Keyboard shortcuts", icon: "help", keywords: "keys hotkeys", run: () => (currentPageCommands()?.help ?? (() => setHelp(true)))() },
      { id: "theme:light", group: "Appearance", label: "Use the light theme", icon: "sun", keywords: "colour color mode", run: () => setTheme("light") },
      { id: "theme:dark", group: "Appearance", label: "Use the dark theme", icon: "moon", keywords: "colour color mode night", run: () => setTheme("dark") },
      { id: "theme:system", group: "Appearance", label: "Match the system theme", icon: "settings", keywords: "colour color mode auto", run: () => setTheme("system") },
    );
    if (!text) return result;
    const words = text.toLowerCase().split(/\s+/);
    // Names where each word typed starts a word come first ("arch": Archive before Search); the free-text search is last.
    const place = (command: Command) => (command.id === "search" ? 2 : words.every((word) => ` ${command.label.toLowerCase()}`.includes(` ${word}`)) ? 0 : 1);
    return result.filter((command) => {
      const haystack = `${command.label} ${command.group} ${command.keywords ?? ""}`.toLowerCase();
      return command.id === "search" || words.every((word) => haystack.includes(word));
    }).sort((a, b) => place(a) - place(b));
  }, [nav, badges, query, router, open]);

  const active = Math.min(index, commands.length - 1);
  const optionId = (position: number) => `${listId}-${position}`;
  useEffect(() => {
    list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
  }, [active, open]);

  const run = (command: Command | undefined) => {
    if (!command) return;
    setOpen(false);
    // After this dialog has gone: an action here may open one of its own, or move the focus.
    setTimeout(command.run, 0);
  };

  const onKeyDown = (event: React.KeyboardEvent) => {
    const last = commands.length - 1;
    if (event.key === "ArrowDown") setIndex(active >= last ? 0 : active + 1);
    else if (event.key === "ArrowUp") setIndex(active <= 0 ? last : active - 1);
    else if (event.key === "Home") setIndex(0);
    else if (event.key === "End") setIndex(last);
    else if (event.key === "Enter") run(commands[active]);
    else return;
    event.preventDefault();
  };

  return (
    <>
      <Dialog open={open} onClose={() => setOpen(false)} title="Jump to" description="Type to filter, then press Enter. Arrow keys move.">
        <Input
          data-autofocus
          role="combobox"
          aria-label="Screen or action"
          aria-expanded="true"
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={commands.length ? optionId(active) : undefined}
          placeholder="A screen, an action, or text to search for"
          autoComplete="off"
          enterKeyHint="go"
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setIndex(0);
          }}
          onKeyDown={onKeyDown}
        />
        <ul className="act-palette-list" id={listId} ref={list} role="listbox" aria-label="Screens and actions">
          {commands.map((command, position) => (
            <li key={command.id} role="presentation">
              {(position === 0 || commands[position - 1]!.group !== command.group) && <div className="act-palette-heading">{command.group}</div>}
              <div
                id={optionId(position)}
                role="option"
                aria-selected={position === active}
                className="act-palette-option"
                onPointerMove={() => position !== active && setIndex(position)}
                onClick={() => run(command)}
              >
                <Icon name={command.icon} size={16} />
                <span>{command.label}</span>
                {command.hint && <Kbd>{command.hint.replace("shift+", "⇧")}</Kbd>}
                <NavCount badge={command.badge} />
              </div>
            </li>
          ))}
          {commands.length === 0 && <li className="ui-muted" style={{ padding: "var(--s-3)" }}>Nothing matches.</li>}
        </ul>
      </Dialog>

      <Dialog open={help} onClose={() => setHelp(false)} title="Keyboard shortcuts" description="Shortcuts are off while you type in a field.">
        <Stack gap={5}>
          {SHORTCUTS.map((section) => (
            <section key={section.title} aria-label={section.title}>
              <h3 style={{ marginBottom: "var(--s-2)" }}>{section.title}</h3>
              <dl className="act-keys">
                {section.keys.map(([keys, text]) => (
                  <div key={text} style={{ display: "contents" }}>
                    <dt>
                      {keys.map((key, position) => (
                        <span key={key}>
                          {position > 0 && " + "}
                          <Kbd>{key}</Kbd>
                        </span>
                      ))}
                    </dt>
                    <dd>{text}</dd>
                  </div>
                ))}
              </dl>
            </section>
          ))}
        </Stack>
      </Dialog>
    </>
  );
}
