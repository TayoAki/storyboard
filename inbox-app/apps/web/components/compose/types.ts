import type { ComposeMode } from "./prefill";

/** What the compose page hands to the editor. Everything here was worked out on the server from the mailbox. */
export type ComposerInitial = {
  /** Names this editor for autosave. A new one for every page load. */
  composerId: string;
  mode: ComposeMode;
  /** Set when an existing draft was opened. */
  draftId: string | null;
  to: string[];
  cc: string[];
  subject: string;
  body: string;
  /** For a reply: the message being answered. The draft goes on its conversation. */
  inReplyToMessageId?: string;
  /** True when the email belongs to a conversation that already has messages. */
  threaded: boolean;
  /** The domains already on that conversation. */
  threadDomains?: string[];
  /** Where to go after sending, closing or discarding. Already checked to be a path on this site. */
  returnTo: string;
  undoSeconds: number;
  provider: string;
  /** Who the user can write as. Empty when they have not set up anything: then the choice is not shown. */
  identities: { id: string; label: string; signatureId: string | null }[];
  /** The one chosen to start with. Null: the mailbox's own address without a name. */
  identityId: string | null;
  signatures: { id: string; name: string; body: string }[];
  /** For a forward: the original's files, which go along unless they are taken off. */
  bring?: { messageId: string; files: { id: string; name: string; size: number }[] };
};

export type Content = { to: string[]; cc: string[]; subject: string; body: string; /** Left out while the draft keeps who it was from. */ identityId?: string | null };

export type SendJson = { id: string; draftId: string; status: "queued" | "sending" | "sent" | "failed" | "unknown" | "cancelled"; sendAfter: string | null; error: string | null; finishedAt: string | null };

/** One row of the outbox, as the page passes it to the list. Dates are ISO strings. */
export type OutboxRow = {
  id: string;
  draftId: string;
  status: SendJson["status"];
  to: string[];
  cc: string[];
  subject: string;
  mode: "now" | "later" | "resend";
  sendAfter: string | null;
  createdAt: string;
  finishedAt: string | null;
  error: string | null;
  resolution: "sent" | "not_sent_resend" | "not_sent_keep" | null;
  resentAs: string | null;
  /** Only for a send whose outcome is unknown: whether the draft is still in the mailbox. Null when that could not be read. */
  draftStillThere: boolean | null;
  /** True when opening the draft to edit or send again makes sense. */
  canOpenDraft: boolean;
};

/** Where the outbox sends people to look for an email that may have gone out. The mailbox screens are built separately; this is their address for sent mail. */
export const SENT_FOLDER_URL = "/mail?view=sent";
export const OUTBOX_URL = "/mail/compose/outbox";
