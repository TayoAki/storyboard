/** Most made-up senders take the one-press unsubscribe request, as most real ones do; the same one always does or never does. */
export const oneClick = (domain: string): Record<string, string> =>
  ([...domain].reduce((sum, letter) => sum + letter.charCodeAt(0), 0) % 4 === 0 ? {} : { "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" });
