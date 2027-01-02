import type { MailOpName } from "@app/mail";

/** Words for the recent changes list: "Archived 3 conversations". */
export function caption(action: MailOpName, count: number, label?: string): string {
  const what = count === 1 ? "1 conversation" : `${count.toLocaleString("en")} conversations`;
  switch (action) {
    case "archive": return `Archived ${what}`;
    case "unarchive": return `Moved ${what} to the inbox`;
    case "mark_read": return `Marked ${what} read`;
    case "mark_unread": return `Marked ${what} unread`;
    case "star": return `Starred ${what}`;
    case "unstar": return `Removed the star from ${what}`;
    case "add_label": return `Labelled ${what} “${label}”`;
    case "remove_label": return `Removed “${label}” from ${what}`;
    case "trash": return `Deleted ${what}`;
    case "untrash": return `Put ${what} back from the trash`;
  }
}
