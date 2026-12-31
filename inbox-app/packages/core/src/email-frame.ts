import type { CleanEmail } from "./email-html";

/**
 * The document an email is shown in, and the headers it is served with. The
 * document is already harmless (email-html.ts). This is the second line of
 * defence: even if something slipped through, the browser runs no script,
 * sends no form, opens no window, makes no request of any kind and gives the
 * page no origin, whether it is in the app's frame or opened by itself.
 */
export const EMAIL_FRAME_POLICY = "default-src 'none'; img-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'; sandbox";
export const EMAIL_FRAME_HEADERS: Record<string, string> = {
  // The charset is stated, so the bytes cannot be read as another one.
  "content-type": "text/html; charset=utf-8",
  "content-security-policy": EMAIL_FRAME_POLICY,
  "x-content-type-options": "nosniff",
  "x-frame-options": "SAMEORIGIN",
  "referrer-policy": "no-referrer",
  "cross-origin-resource-policy": "same-origin",
  "cross-origin-opener-policy": "same-origin",
  "permissions-policy": "camera=(), microphone=(), geolocation=(), payment=(), fullscreen=()",
  "cache-control": "private, no-store",
  "x-robots-tag": "noindex",
};

const LOOK = `html{color-scheme:light;background:#fff}body{margin:0;padding:12px;color:#111;background:#fff;font:15px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif;overflow-wrap:anywhere}
img{max-width:100%;height:auto;vertical-align:middle}table{max-width:100%;border-collapse:separate}blockquote{margin:8px 0 8px 4px;padding-left:12px;border-left:3px solid #ccc}pre{white-space:pre-wrap}
.l{text-decoration:underline}.n{font:600 11px/1 system-ui,sans-serif;color:#174ea6;background:#eef3fc;border-radius:3px;padding:1px 3px;margin:0 2px;text-decoration:none;display:inline-block}
.w{font:600 11px/1.3 system-ui,sans-serif;color:#8a1c12;background:#fdecea;border-radius:3px;padding:1px 4px;margin:0 2px;display:inline-block}.i{color:#555;background:#f1f1f1;border-radius:3px;padding:1px 6px;font-size:12px}`;

export const emailDocument = (email: Pick<CleanEmail, "html">, scale: 100 | 115 | 130 = 100): string =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Email</title><style>${LOOK}${scale === 100 ? "" : `body{zoom:${scale / 100}}`}</style></head><body>${email.html}</body></html>`;
