"use client";

import { Icon, Kbd } from "@/components/ui";
import { OPEN_PALETTE } from "./page-commands";

/** Opens the command palette. In the top bar, where it covers nothing. */
export function JumpButton() {
  return (
    <button type="button" className="ui-btn ui-btn-secondary ui-btn-sm jump-button" aria-haspopup="dialog" aria-label="Jump to a screen or action" title="Jump to a screen or action (Ctrl+K, or ⌘K)" onClick={() => window.dispatchEvent(new Event(OPEN_PALETTE))}>
      <Icon name="search" size={16} />
      <span className="jump-button-text">Jump to <Kbd>Ctrl</Kbd> <Kbd>K</Kbd></span>
    </button>
  );
}
