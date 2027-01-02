import type { Message } from "./types";

/**
 * Attachments as the app describes them, and the pure rules about them: what
 * counts as which kind of file, which names are safe to show and to save under,
 * and which files may not be attached. No I/O, and never any content.
 */
export type MessageAttachment = {
  /** Names the attachment within its message or draft. Opaque: pass it back as it is. */
  id: string;
  /** The file name, already cleaned with `cleanFileName`. It came from a stranger: show it as text only. */
  name: string;
  /** The media type the sender claimed, lower-cased. Nothing may be decided about safety from it. */
  type: string;
  /** Size in bytes. 0 when the provider did not say. */
  size: number;
};

export const ATTACHMENT_LIMITS = {
  /** One file. The web server reads at most 10 MB of a request, so this leaves room. */
  file: 8 * 1024 * 1024,
  /** All files of one email together. Gmail's own limit is 25 MB after encoding, which adds a third. */
  email: 15 * 1024 * 1024,
  filesPerEmail: 10,
  /** The largest attachment the download route hands out. */
  download: 25 * 1024 * 1024,
  name: 150,
} as const;

// Control characters, and the invisible ones that reorder text ("exe.gpj" shown as "jpg.exe") or hide in it.
const INVISIBLE = /[\u0000-\u001f\u007f-\u009f\u00ad\u061c\u180e\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff\ufff9-\uffff]/g;
const RESERVED = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/i;

/**
 * A file name that is safe to show, to put in a header and to save under on
 * any system: no folders, no control or direction-changing characters, no
 * leading or trailing dots, no reserved device name, a bounded length with
 * the extension kept. Never empty.
 */
export function cleanFileName(raw: unknown): string {
  let name = String(raw ?? "").normalize("NFC").replace(/\p{Cs}/gu, "").replace(INVISIBLE, "");
  name = name.replace(/[/\\:*?"<>|]/g, "_").replace(/\s+/g, " ").replace(/^[\s._]+(?=\S)/, "").replace(/[\s.]+$/, "");
  if (!name || /^[_\s.]*$/.test(name)) return "file";
  const dot = name.lastIndexOf(".");
  const stem = dot > 0 ? name.slice(0, dot) : name;
  if (RESERVED.test(stem.split(".")[0]!.trim())) name = `file-${name}`;
  const letters = [...name];
  if (letters.length <= ATTACHMENT_LIMITS.name) return name;
  const extension = extensionOf(name);
  const tail = extension && extension.length <= 12 ? `.${extension}` : "";
  return `${letters.slice(0, ATTACHMENT_LIMITS.name - tail.length).join("").replace(/[\s.]+$/, "")}${tail}`;
}

/** "Report.final.PDF" -> "pdf". Empty when there is none. */
export function extensionOf(name: string): string {
  const match = /[^.]\.([\p{L}\p{N}_-]{1,20})$/u.exec(name.trim());
  return match ? match[1]!.toLowerCase() : "";
}

/** A media type in its plain form, or "application/octet-stream" when it is not one. Parameters are dropped. */
export function cleanMediaType(raw: unknown): string {
  const type = String(raw ?? "").split(";")[0]!.trim().toLowerCase();
  return /^[a-z0-9][a-z0-9!#$&^_.+-]{0,60}\/[a-z0-9][a-z0-9!#$&^_.+-]{0,80}$/.test(type) ? type : "application/octet-stream";
}

/** Programs and scripts. Mail services refuse them, and nobody expects one from this app. */
const PROGRAMS = new Set(
  "ade adp apk app appx bat cab chm cmd com cpl dll dmg exe gadget hta inf ins iso isp jar js jse lib lnk mde msc msi msix msp mst nsh pif ps1 psm1 reg scr sct sh shb sys vb vbe vbs vhd vxd wsc wsf wsh xll".split(" "),
);
export const isProgramFile = (name: string) => PROGRAMS.has(extensionOf(name));

/** Why a file cannot be attached, in plain words, or null when it can. `name` must be cleaned already. */
export function fileProblem(file: { name: string; size: number }, max: number = ATTACHMENT_LIMITS.file): string | null {
  if (isProgramFile(file.name)) return `“${file.name}” is a program or a script. Mail services refuse those.`;
  if (!Number.isFinite(file.size) || file.size <= 0) return `“${file.name}” is empty.`;
  if (file.size > max) return `“${file.name}” is ${formatBytes(file.size)}. A file can be up to ${formatBytes(max)}.`;
  return null;
}

/** "840 bytes", "12 KB", "3.4 MB". */
export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${Math.max(0, Math.round(bytes))} bytes`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  const mb = bytes / (1024 * 1024);
  return `${mb >= 10 || Number.isInteger(mb) ? Math.round(mb) : mb.toFixed(1)} MB`;
}

// ---- for rule conditions ------------------------------------------------------

export const FILE_KINDS = ["pdf", "document", "spreadsheet", "presentation", "image", "archive", "calendar", "audio", "video", "other"] as const;
export type FileKind = (typeof FILE_KINDS)[number];

const BY_EXTENSION: Record<Exclude<FileKind, "other">, string> = {
  pdf: "pdf",
  document: "doc docx docm odt rtf txt md pages wpd",
  spreadsheet: "xls xlsx xlsm xlsb ods csv tsv numbers",
  presentation: "ppt pptx pptm pps ppsx odp key",
  image: "png jpg jpeg gif webp bmp tif tiff heic heif svg avif",
  archive: "zip rar 7z tar gz tgz bz2 xz",
  calendar: "ics vcs",
  audio: "mp3 m4a wav ogg flac aac",
  video: "mp4 mov avi mkv webm m4v",
};
const KIND_OF = new Map(Object.entries(BY_EXTENSION).flatMap(([kind, list]) => list.split(" ").map((extension) => [extension, kind as FileKind] as const)));

/**
 * What kind of file this is. The name decides, because that is what the
 * recipient's computer goes by; the claimed media type is read only when the
 * name has no extension the app knows.
 */
export function fileKind(file: Pick<MessageAttachment, "name" | "type">): FileKind {
  const known = KIND_OF.get(extensionOf(file.name));
  if (known) return known;
  if (extensionOf(file.name)) return "other";
  const type = cleanMediaType(file.type);
  if (type === "application/pdf") return "pdf";
  if (type === "text/calendar") return "calendar";
  if (type === "application/zip") return "archive";
  if (type === "text/csv" || type.includes("spreadsheet") || type === "application/vnd.ms-excel") return "spreadsheet";
  if (type.includes("presentation") || type === "application/vnd.ms-powerpoint") return "presentation";
  if (type === "text/plain" || type === "application/msword" || type.includes("wordprocessing")) return "document";
  const top = type.split("/")[0];
  return top === "image" || top === "audio" || top === "video" ? top : "other";
}

/** Written out as plain text when shown, whatever they are. Web pages and drawings are left out: as text they help nobody. */
const AS_TEXT = new Set("txt md csv tsv log json ics vcs vcf yaml yml ini srt".split(" "));
const AS_PICTURE = new Set(["png", "jpg", "jpeg", "gif", "webp"]);
export type PreviewKind = "picture" | "pdf" | "text";

/** How a file can be looked at without saving it, going by its name, or null when it cannot. The server looks at the content before it shows anything. */
export function previewKind(file: Pick<MessageAttachment, "name" | "type">): PreviewKind | null {
  const extension = extensionOf(file.name);
  if (extension) return extension === "pdf" ? "pdf" : AS_PICTURE.has(extension) ? "picture" : AS_TEXT.has(extension) ? "text" : null;
  const type = cleanMediaType(file.type);
  if (type === "application/pdf") return "pdf";
  if (type === "text/plain" || type === "text/csv") return "text";
  return /^image\/(png|jpeg|gif|webp)$/.test(type) ? "picture" : null;
}

/**
 * For a rule condition: true when the message has an attachment, and, when
 * `wanted` is given, one of that kind. `wanted` is a comma- or pipe-separated
 * list of kinds ("pdf, image") and extensions (".docx" or "docx").
 *
 * Returns null when the provider did not report attachments, so that a
 * condition is never taken as "has none" for mail nobody looked at. A list
 * with nothing usable in it matches nothing.
 */
export function hasAttachment(message: Pick<Message, "attachments">, wanted?: string | null): boolean | null {
  if (message.attachments === undefined) return null;
  if (wanted === undefined || wanted === null || !wanted.trim()) return message.attachments.length > 0;
  const list = wanted.split(/[,|]/).map((part) => part.trim().toLowerCase()).filter(Boolean);
  return message.attachments.some((file) =>
    list.some((part) => (!part.startsWith(".") && (FILE_KINDS as readonly string[]).includes(part) ? fileKind(file) === part : extensionOf(file.name) === part.replace(/^\./, ""))),
  );
}
