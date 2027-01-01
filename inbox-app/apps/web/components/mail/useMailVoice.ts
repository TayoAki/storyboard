"use client";

import type { VoiceOp } from "@app/core";
import { useVoice, type VoiceScreen } from "@/components/voice/registry";
import { describeChange } from "./list-state";
import { useMailPrefs } from "./MailPrefs";
import { useMailRights } from "./Rights";
import { resolveKeys } from "./shortcuts";
import type { MailAction } from "./types";
import type { MailKeyHandlers } from "./useMailKeys";

type More = {
  about: VoiceScreen["about"];
  /** How many conversations a change would be made to, and the change. Null when there is none. */
  change: (action: MailAction) => number | null;
  snooze: (until: string) => Promise<string | null>;
  /** Opens the box for an answer to what `about` names. */
  answer?: () => void;
  round?: boolean;
  /** What this screen does differently, by the name of the command. */
  own?: Partial<Record<string, () => string | null | void>>;
};

/** What the keys do on a mail screen, by voice: the same handlers, so that a spoken "archive" and the key E are one thing. */
export function useMailVoice(keys: MailKeyHandlers, more: More): void {
  const { shortcuts, shortcutsOn } = useMailPrefs();
  const { act } = useMailRights();
  const call = (name: string): string | null | void | false => {
    const own = more.own?.[name];
    if (own) return own();
    const simple: Record<string, (() => void) | undefined> = {
      next: () => keys.move(1), previous: () => keys.move(-1), open: keys.open, back: keys.back, undo: keys.undo, reply: keys.reply, replyAll: keys.replyAll, forward: keys.forward, compose: keys.compose,
      block: keys.block, select: keys.select, translate: keys.translate, copy: keys.copy, comment: keys.comment, layout: keys.layout, labels: keys.label,
    };
    const run = simple[name];
    if (!run) return false;
    if (["open", "reply", "replyAll", "forward", "block", "select", "translate", "copy", "comment", "labels"].includes(name) && !more.about()) return null;
    run();
  };
  useVoice("screen", {
    round: more.round,
    // Somebody who gave V to something else, or switched the keys off, keeps the button and the other keys.
    holdKey: shortcutsOn && !Object.values(resolveKeys(shortcuts)).includes("v"),
    about: more.about,
    change: (op: VoiceOp, label?: string) => {
      const action = { op, ...(label ? { label } : {}) } as MailAction;
      const count = more.change(action);
      return count ? describeChange(action, count) : null;
    },
    snooze: async (until) => {
      if (!more.about()) return null;
      if (until) return more.snooze(until);
      keys.snooze();
    },
    run: call,
    answer: more.answer,
  }, act);
}
