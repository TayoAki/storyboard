/** Pure helpers for VirtualList, SplitPanes, Combobox and CodeView. No React, so they can be unit-tested. */

/** Headings between the rows: `at` holds the index of each row that has one above it, in order, and every heading is `height` tall. */
export type Bands = { at: number[]; height: number };
const NO_BANDS: Bands = { at: [], height: 0 };

/** How many headings stand above row `index`, its own included. */
function bandsAbove(index: number, at: number[]): number {
  let low = 0;
  let high = at.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (at[middle]! <= index) low = middle + 1;
    else high = middle;
  }
  return low;
}
/** Where row `index` starts, its own heading included when it has one. */
function rowStart(index: number, rowHeight: number, { at, height }: Bands): number {
  const above = bandsAbove(index, at);
  return index * rowHeight + (above > 0 && at[above - 1] === index ? above - 1 : above) * height;
}

/** Which rows of a long list to draw: those in view plus `overscan` on each side. `end` is exclusive. */
export function windowRange(scrollTop: number, viewportHeight: number, rowHeight: number, count: number, overscan = 6, bands: Bands = NO_BANDS): { start: number; end: number; offset: number; total: number } {
  const total = count * rowHeight + (count > 0 ? bands.at.length * bands.height : 0);
  if (count === 0 || rowHeight <= 0) return { start: 0, end: 0, offset: 0, total: 0 };
  const top = Math.max(0, Math.min(scrollTop, Math.max(0, total - viewportHeight)));
  let first = Math.min(count - 1, Math.floor(top / rowHeight));
  while (first > 0 && rowStart(first, rowHeight, bands) > top) first = Math.max(0, first - Math.max(1, Math.floor((rowStart(first, rowHeight, bands) - top) / (rowHeight + bands.height))));
  const visible = Math.ceil(viewportHeight / rowHeight) + 1;
  const start = Math.max(0, first - overscan);
  const end = Math.min(count, first + visible + overscan);
  return { start, end, offset: rowStart(start, rowHeight, bands), total };
}

/** The scroll position that brings row `index` fully into view, moving as little as possible. */
export function scrollToShow(index: number, scrollTop: number, viewportHeight: number, rowHeight: number, bands: Bands = NO_BANDS): number {
  const top = rowStart(index, rowHeight, bands);
  const bottom = index * rowHeight + bandsAbove(index, bands.at) * bands.height + rowHeight;
  if (top < scrollTop) return top;
  if (bottom > scrollTop + viewportHeight) return bottom - viewportHeight;
  return scrollTop;
}

/** Where a key press moves the highlighted row of a list. Returns null for keys that do not move it. */
export function moveIndex(key: string, index: number, count: number, page = 10): number | null {
  if (count === 0) return null;
  const clamp = (value: number) => Math.max(0, Math.min(count - 1, value));
  if (key === "ArrowDown") return clamp(index + 1);
  if (key === "ArrowUp") return clamp(index - 1);
  if (key === "Home") return 0;
  if (key === "End") return count - 1;
  if (key === "PageDown") return clamp(index + page);
  if (key === "PageUp") return clamp(index - page);
  return null;
}

/** Keeps a pane's width inside its limits and leaves at least `reserve` pixels for the rest. */
export function clampPane(size: number, limits: { min: number; max: number }, available: number, reserve: number): number {
  const most = Math.max(limits.min, Math.min(limits.max, available - reserve));
  return Math.round(Math.max(limits.min, Math.min(most, size)));
}

export type Option = { value: string; label: string; hint?: string; disabled?: boolean };

/**
 * Options matching what was typed: every word must appear in the label or
 * hint. Labels that start with the text come first; otherwise the given order is kept.
 */
export function filterOptions<T extends Option>(options: T[], query: string, limit = 200): T[] {
  const text = query.trim().toLowerCase();
  if (!text) return options.slice(0, limit);
  const words = text.split(/\s+/);
  const scored: { option: T; rank: number; at: number }[] = [];
  options.forEach((option, at) => {
    const label = option.label.toLowerCase();
    const haystack = `${label} ${option.hint?.toLowerCase() ?? ""}`;
    if (!words.every((word) => haystack.includes(word))) return;
    scored.push({ option, at, rank: label === text ? 0 : label.startsWith(text) ? 1 : label.split(/\s+/).some((word) => word.startsWith(words[0]!)) ? 2 : 3 });
  });
  return scored.sort((a, b) => a.rank - b.rank || a.at - b.at).slice(0, limit).map((entry) => entry.option);
}

export type CodeToken = { kind: "key" | "string" | "number" | "literal" | "punct" | "text"; text: string };

/** Splits JSON text into coloured parts. Works on any text: what is not recognisably JSON comes back as plain "text". */
export function tokenizeJson(source: string): CodeToken[] {
  const tokens: CodeToken[] = [];
  const pattern = /("(?:\\.|[^"\\])*")(\s*:)?|(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)|\b(true|false|null)\b|([{}[\],:])/g;
  let last = 0;
  for (const match of source.matchAll(pattern)) {
    const at = match.index;
    if (at > last) tokens.push({ kind: "text", text: source.slice(last, at) });
    if (match[1] !== undefined) {
      tokens.push({ kind: match[2] ? "key" : "string", text: match[1] });
      if (match[2]) tokens.push({ kind: "punct", text: match[2] });
    } else if (match[3] !== undefined) tokens.push({ kind: "number", text: match[3] });
    else if (match[4] !== undefined) tokens.push({ kind: "literal", text: match[4] });
    else tokens.push({ kind: "punct", text: match[5]! });
    last = at + match[0].length;
  }
  if (last < source.length) tokens.push({ kind: "text", text: source.slice(last) });
  return tokens;
}

/** Text for the code viewer: strings as they are, anything else as indented JSON (never throws). */
export function toCodeText(value: unknown): string {
  if (typeof value === "string") return value;
  try {
    return JSON.stringify(value, null, 2) ?? String(value);
  } catch {
    return String(value);
  }
}

/** A file name that is safe on every system: no path parts, no control or reserved characters, a sensible length, never empty. */
export function safeFilename(name: string, fallback = "download"): string {
  const base = name.normalize("NFKC").replace(/[\u0000-\u001f\u007f<>:"/\\|?*]+/g, "-").replace(/\s+/g, " ").replace(/^[\s.-]+|[\s.-]+$/g, "");
  const dot = base.lastIndexOf(".");
  const stem = (dot > 0 ? base.slice(0, dot) : base).slice(0, 120).replace(/[\s.-]+$/g, "");
  const extension = dot > 0 ? base.slice(dot).replace(/[^.\w]/g, "").slice(0, 16) : "";
  const safe = `${stem}${extension}`;
  // Names Windows reserves, with or without an extension.
  return !stem || /^(con|prn|aux|nul|com\d|lpt\d)$/i.test(stem) ? `${fallback}${extension}` : safe;
}
