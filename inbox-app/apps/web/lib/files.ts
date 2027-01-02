import { cleanFileName, previewKind } from "@app/core";
import { pictureType } from "@app/mail";

/** Receiving and handing out files, for API routes. */

/** The request's raw body, or null when it is larger than `max`. Stops reading at the limit, whatever the request claims its size is. */
export async function readBody(request: Request, max: number): Promise<Buffer | null> {
  if (Number(request.headers.get("content-length") ?? 0) > max) return null;
  const reader = request.body?.getReader();
  if (!reader) return Buffer.alloc(0);
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return Buffer.concat(chunks);
    size += value.length;
    if (size > max) {
      await reader.cancel().catch(() => {});
      return null;
    }
    chunks.push(value);
  }
}

/**
 * Content-Disposition for a file whose name came from a stranger: always a
 * download. The plain name is ASCII without quotes or backslashes; the real one is
 * percent-encoded (RFC 6266), so nothing in it can end the header or start another.
 */
export function attachmentHeader(name: string): string {
  const clean = cleanFileName(name);
  const plain = clean.replace(/[^\x20-\x7e]/g, "_").replace(/["\\%;]/g, "_");
  const encoded = encodeURIComponent(clean).replace(/['()*!]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);
  return `attachment; filename="${plain}"; filename*=UTF-8''${encoded}`;
}

/**
 * A file as a download, never as something the browser would show or run in
 * this site's name: a neutral media type whatever the file claims to be,
 * `nosniff`, and a policy that would leave even a misbehaving browser with
 * an empty sandbox.
 */
export const fileDownload = (name: string, content: Buffer): Response =>
  new Response(new Uint8Array(content), {
    headers: {
      "content-type": "application/octet-stream",
      "content-disposition": attachmentHeader(name),
      "content-length": String(content.length),
      "x-content-type-options": "nosniff",
      "content-security-policy": "default-src 'none'; sandbox",
      "cross-origin-resource-policy": "same-origin",
      "cache-control": "private, no-store",
    },
  });

/** Text longer than this is cut when shown. */
export const TEXT_SHOWN = 300_000;

/**
 * A file to look at without saving it, or null when it cannot be shown. The
 * content decides what it is, never the name or what the sender claimed, and
 * only three kinds are let through: pictures a browser only paints, a PDF for
 * the browser's own closed-off viewer, and words, sent as plain text. Web
 * pages and drawings (SVG), which could run scripts in this site's name, are
 * only ever a download.
 */
export function filePreview(name: string, type: string, content: Buffer): Response | null {
  const picture = pictureType(content);
  const pdf = content.subarray(0, 5).toString("latin1") === "%PDF-";
  let body: Uint8Array<ArrayBuffer> = new Uint8Array(content);
  let media = picture ? `image/${picture}` : "application/pdf";
  if (!picture && !pdf) {
    if (previewKind({ name, type }) !== "text" || content.includes(0)) return null;
    body = new TextEncoder().encode(new TextDecoder("utf-8").decode(content.subarray(0, TEXT_SHOWN)));
    media = "text/plain; charset=utf-8";
  }
  return new Response(body, {
    headers: {
      "content-type": media,
      "content-disposition": attachmentHeader(name).replace(/^attachment/, "inline"),
      "content-length": String(body.length),
      "x-content-type-options": "nosniff",
      // A browser's PDF viewer does not start inside a sandbox; it is closed off by itself.
      "content-security-policy": pdf && !picture ? "frame-ancestors 'self'" : "default-src 'none'; sandbox; frame-ancestors 'self'",
      "cross-origin-resource-policy": "same-origin",
      "cache-control": "private, no-store",
      ...(body.length < content.length ? { "x-cut": "1" } : {}),
    },
  });
}
