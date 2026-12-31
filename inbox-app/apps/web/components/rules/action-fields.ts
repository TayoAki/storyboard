/**
 * How each rule action looks in the rule builder, the assistant and the
 * summaries. An action listed in lib/rule-actions.ts works everywhere without
 * an entry here (it gets its plain name); one line here gives it proper words
 * and a control. No builder change is needed.
 *
 * To add an action, append ONE line to ACTION_FIELDS. This file is merged with
 * a union driver, so only ever add whole lines. The keys:
 *
 *   label    the checkbox: "Notify me".
 *   help     one short sentence under it. Optional.
 *   phrase   ends the sentence "Then …": "notify you". {value} is the parameter's value.
 *   does     the same as an order, for the trust explanation: "Notify you". Optional: phrase with a capital.
 *   place    true when it decides where the email ends up. These are offered as one choice. Optional.
 *   noUndo   true when it cannot be taken back even though it runs like a reversible action (a message to the user). Optional.
 *   input    the control for the action's one parameter (the `param` in lib/rule-actions.ts):
 *     kind         "text", "longtext", "email", "tags" (several values, one action each), "choice", or "choices" (several of them, stored with commas between).
 *     label, hint, placeholder, required, maxLength
 *     choicesFrom  "choice" only: an API path of this app that answers GET with
 *                  { "choices": [{ "value": "stored in the rule", "label": "shown to the user" }] }.
 *                  A list the path already returns under another name works too: set choicesKey, and each entry's
 *                  id and name are used ("/api/things" answering { "things": [{ "id", "name" }] }).
 *                  A choice whose value means nothing to a reader (an id) should leave {value} out of `phrase`.
 *
 * Whether an action can be undone, and what needs approval, comes from TIER in
 * @app/core, never from here. Checks on the value belong in lib/rule-schema.ts.
 */
export type ActionInput = {
  kind: "text" | "longtext" | "email" | "tags" | "choice" | "choices";
  label: string;
  hint?: string;
  placeholder?: string;
  required?: boolean;
  maxLength?: number;
  choicesFrom?: `/api/${string}`;
  choicesKey?: string;
};
export type ActionField = { label: string; help?: string; phrase: string; does?: string; place?: boolean; noUndo?: boolean; input?: ActionInput };

export const ACTION_FIELDS: Record<string, ActionField> = {
  label: { label: "Add labels", phrase: "label it “{value}”", does: "Add the label “{value}”", input: { kind: "tags", label: "Add labels", hint: "Press Enter after each label.", placeholder: "Receipts" } },
  mark_read: { label: "Mark it read", phrase: "mark it read", does: "Mark the email read" },
  star: { label: "Star it", phrase: "star it", does: "Star the email" },
  archive: { label: "Archive it", help: "Moves it out of the inbox. It is not deleted.", phrase: "archive it", does: "Archive the email", place: true },
  move_folder: { label: "Move it to a folder", help: "Files it in one folder, out of the inbox.", phrase: "move it to the folder “{value}”", does: "Move the email to the folder “{value}”", place: true, input: { kind: "text", label: "Folder", placeholder: "Invoices", required: true, maxLength: 60 } },
  mark_spam: { label: "Mark it as spam", help: "Moves it to spam. Your mail service may also learn from this.", phrase: "mark it as spam", does: "Mark the email as spam", place: true },
  draft_reply: { label: "Draft a reply", help: "The AI writes a reply and saves it in your drafts. You decide whether to send it.", phrase: "write a draft reply for you to review", does: "Save a draft reply in your drafts (the app never sends a draft)", input: { kind: "longtext", label: "Guidance for the draft", hint: "Tone, what to say, what to avoid.", placeholder: "Friendly and short. Offer a call next week.", maxLength: 1000 } },
  attach_files: { label: "Attach files to the draft", help: "Files from your own library. Only you choose them: the AI and the email have no say.", phrase: "attach your files to the draft", does: "Put your files on the draft", input: { kind: "choices", label: "Files", hint: "At most 5. Add files on the Files screen.", required: true, choicesFrom: "/api/rules/choices/files" } },
  reply: { label: "Send a fixed reply", help: "The same text every time, to whoever sent the email.", phrase: "send your fixed reply", input: { kind: "longtext", label: "Reply text", placeholder: "Thanks for your email. We reply within one working day.", required: true, maxLength: 5000 } },
  forward: { label: "Forward it", help: "To one address that you type here, with a note if you like.", phrase: "forward it to {value}", does: "Forward the email to {value}", input: { kind: "email", label: "Forward to", hint: "Only this address ever receives the forward. The AI cannot change it.", placeholder: "books@yourcompany.com", required: true } },
  notify: { label: "Notify me", help: "Sends a short message to a channel you connected, such as Slack or Telegram.", phrase: "notify you", does: "Send you a notification", noUndo: true, input: { kind: "choice", label: "Channel", required: true, choicesFrom: "/api/channels", choicesKey: "channels" } },
  set_category: { label: "Set the sender’s category", help: "Puts the sender in one of your categories. A category you chose yourself for a sender is kept.", phrase: "put the sender in the category “{value}”", input: { kind: "choice", label: "Category", required: true, choicesFrom: "/api/rules/choices/categories" } },
  create_task: { label: "Make a task", help: "Puts it on your Tasks screen, with a link to the email. One email makes one task.", phrase: "make a task", does: "Make a task", input: { kind: "choice", label: "Task template", hint: "Without a template, the task is named after the subject. The email has no say in the project or the person.", choicesFrom: "/api/tasks/choices" } },
  add_to_digest: { label: "Add it to your digest", help: "Lists it in the summary email the app sends you.", phrase: "add it to your digest", does: "Add the email to your digest" },
  call_tool: { label: "Use a connected tool", help: "Runs a step you saved under Connected tools. It always waits: you see exactly what would be sent before anything is.", phrase: "ask you before using a connected tool", does: "Use a connected tool", input: { kind: "choice", label: "Tool step", hint: "Make steps under Connected tools, Steps.", required: true, choicesFrom: "/api/tools/steps/choices" } },
};
