/** Pure text comparison for DiffView. No React, so it can be unit-tested. */

export type DiffOp = "same" | "add" | "remove";
export type DiffPart = { op: DiffOp; text: string };
export type DiffRow = { op: DiffOp; text: string; before: number | null; after: number | null };

// Above this many cell comparisons the exact method is too slow; fall back to "everything changed".
const LIMIT = 4_000_000;

/** Longest-common-subsequence diff of two token lists. */
export function diffTokens(before: string[], after: string[]): DiffPart[] {
  // Trim what both sides share at the start and the end: most edits are local.
  let start = 0;
  while (start < before.length && start < after.length && before[start] === after[start]) start += 1;
  let endA = before.length;
  let endB = after.length;
  while (endA > start && endB > start && before[endA - 1] === after[endB - 1]) {
    endA -= 1;
    endB -= 1;
  }
  const a = before.slice(start, endA);
  const b = after.slice(start, endB);
  const middle: DiffPart[] = [];
  if (a.length * b.length > LIMIT) {
    middle.push(...a.map((text) => ({ op: "remove" as const, text })), ...b.map((text) => ({ op: "add" as const, text })));
  } else {
    const width = b.length + 1;
    const table = new Uint32Array((a.length + 1) * width);
    for (let i = a.length - 1; i >= 0; i -= 1) {
      for (let j = b.length - 1; j >= 0; j -= 1) {
        table[i * width + j] = a[i] === b[j] ? table[(i + 1) * width + j + 1]! + 1 : Math.max(table[(i + 1) * width + j]!, table[i * width + j + 1]!);
      }
    }
    let i = 0;
    let j = 0;
    while (i < a.length && j < b.length) {
      if (a[i] === b[j]) {
        middle.push({ op: "same", text: a[i]! });
        i += 1;
        j += 1;
      } else if (table[(i + 1) * width + j]! >= table[i * width + j + 1]!) middle.push({ op: "remove", text: a[i++]! });
      else middle.push({ op: "add", text: b[j++]! });
    }
    while (i < a.length) middle.push({ op: "remove", text: a[i++]! });
    while (j < b.length) middle.push({ op: "add", text: b[j++]! });
  }
  return [...before.slice(0, start).map((text) => ({ op: "same" as const, text })), ...middle, ...before.slice(endA).map((text) => ({ op: "same" as const, text }))];
}

/** Line-by-line comparison with line numbers on each side, for the stacked view. */
export function diffLines(before: string, after: string): DiffRow[] {
  const split = (text: string) => (text === "" ? [] : text.replace(/\r\n/g, "\n").split("\n"));
  let a = 0;
  let b = 0;
  return diffTokens(split(before), split(after)).map((part) => ({
    op: part.op,
    text: part.text,
    before: part.op === "add" ? null : ++a,
    after: part.op === "remove" ? null : ++b,
  }));
}

/** Word-by-word comparison for a sentence or a short value. Neighbouring parts of the same kind are joined. */
export function diffWords(before: string, after: string): DiffPart[] {
  const split = (text: string) => text.match(/\s+|[^\s\w]|\w+/g) ?? [];
  const joined: DiffPart[] = [];
  for (const part of diffTokens(split(before), split(after))) {
    const last = joined[joined.length - 1];
    if (last && last.op === part.op) last.text += part.text;
    else joined.push({ ...part });
  }
  return joined;
}

/** How much changed: counts of added and removed rows or parts. */
export function diffStats(parts: { op: DiffOp }[]): { added: number; removed: number; changed: boolean } {
  const added = parts.filter((part) => part.op === "add").length;
  const removed = parts.filter((part) => part.op === "remove").length;
  return { added, removed, changed: added + removed > 0 };
}
