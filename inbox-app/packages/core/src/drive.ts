import { cleanFileName, extensionOf, fileKind, isProgramFile, type MessageAttachment } from "./attachments";

/** Saving attachments in a drive of the person's own: which files are worth it, and how a folder is written. Pure. */

export const DRIVE_APPS = { googledrive: "Google Drive", one_drive: "OneDrive" } as const;
export type DriveApp = keyof typeof DRIVE_APPS;
export const isDriveApp = (app: string | null | undefined): app is DriveApp => app === "googledrive" || app === "one_drive";

export const DRIVE_LIMITS = { folders: 40, depth: 6, path: 200, instructions: 2000, file: 25 * 1024 * 1024 } as const;

/** "Finance / Invoices " -> "Finance/Invoices". Null when nothing usable is left, or it is too deep or too long. */
export function cleanFolderPath(raw: string): string | null {
  const parts = raw.split(/[/\\]/).map((part) => part.trim()).filter(Boolean).map(cleanFileName);
  const path = parts.join("/");
  return parts.length > 0 && parts.length <= DRIVE_LIMITS.depth && path.length <= DRIVE_LIMITS.path ? path : null;
}

/** Pictures smaller than this are logos and signatures. */
const SMALL_PICTURE = 40 * 1024;
const PLUMBING = new Set(["ics", "vcs", "vcf", "p7s", "p7m", "asc", "sig", "dat", "eml"]);
/** A document somebody may want to find again, and not the trimmings of an email. */
export function worthFiling(file: Pick<MessageAttachment, "name" | "type" | "size">): boolean {
  if (isProgramFile(file.name) || file.size > DRIVE_LIMITS.file || PLUMBING.has(extensionOf(file.name))) return false;
  const kind = fileKind(file);
  return kind !== "calendar" && !(kind === "image" && file.size > 0 && file.size < SMALL_PICTURE);
}
