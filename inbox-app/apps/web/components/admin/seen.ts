/** Which announcements this browser has closed. Ids only. */
export const SEEN_COOKIE = "inbox_seen_notices";
export const parseSeen = (value: string | undefined): string[] => (value ?? "").split(".").filter((id) => /^[\w-]{1,80}$/.test(id)).slice(-20);
