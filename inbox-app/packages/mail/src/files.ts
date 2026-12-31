import type { MessageAttachment } from "@app/core";

/** One attachment with its content. */
export type AttachmentContent = MessageAttachment & { content: Buffer };

/** A file to put on a draft. `id` names it there, so putting the same one on twice changes nothing. */
export type OutgoingFile = { id: string; name: string; type: string; content: Buffer };

/**
 * What a draft should carry: the files already on it that stay (every other
 * one is taken off), and new ones. `"all"` keeps everything that is there.
 */
export type DraftFilesInput = { keep: "all" | Pick<MessageAttachment, "id" | "name" | "size">[]; add: OutgoingFile[] };

export class AttachmentNotFound extends Error {
  constructor() {
    super("That attachment was not found.");
    this.name = "AttachmentNotFound";
  }
}
export class AttachmentTooLarge extends Error {
  constructor() {
    super("That attachment is too large to download here.");
    this.name = "AttachmentTooLarge";
  }
}
