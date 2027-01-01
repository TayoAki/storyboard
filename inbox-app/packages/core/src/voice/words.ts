/**
 * Names and words a speech service often spells wrong, put right by plain
 * code, and the small repairs to dictated text that need no model.
 */
const bare = (text: string) => text.toLowerCase().normalize("NFKD").replace(/[^\p{L}\p{N}]/gu, "");

/** How many letters have to change, or swap with their neighbour, to make one word the other. */
export function lettersApart(a: string, b: string): number {
  let older: number[] = [];
  let last = Array.from({ length: b.length + 1 }, (_, at) => at);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      row[j] = Math.min(last[j]! + 1, row[j - 1]! + 1, last[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) row[j] = Math.min(row[j]!, older[j - 2]! + 1);
    }
    older = last;
    last = row;
  }
  return last[b.length]!;
}

/**
 * "dana whitefield at north peak" becomes "Dana Whitfield at Northpeak".
 * A same-sounding spelling counts only for names of six letters or more, so
 * that ordinary words are left alone. `own` are words the person wrote down.
 * Of `people` only whole names count, and a single part of one only where the
 * speech service itself heard a name: "I walked" never becomes "I Walker".
 */
export function withKnownNames(text: string, own: readonly string[], people: readonly string[] = []): string {
  const words = text.split(/\s+/).filter(Boolean);
  const names = [...own, ...people.filter((name) => /\s/.test(name.trim()))];
  const entries = [...new Set(names.map((name) => name.trim()).filter(Boolean))].map((name) => ({ name, key: bare(name), count: name.split(/\s+/).length })).filter((entry) => entry.key.length > 1).sort((a, b) => b.count - a.count || b.key.length - a.key.length);
  const settled = words.map(() => false);
  for (const { name, key, count } of entries) {
    for (let size = Math.max(1, count - 1); size <= count + 1; size++) {
      for (let at = 0; at + size <= words.length; at++) {
        if (settled.slice(at, at + size).some(Boolean)) continue;
        const said = words.slice(at, at + size);
        const core = bare(said.join(""));
        const near = size === count && key.length >= 6 && core[0] === key[0] && lettersApart(core, key) <= (key.length >= 9 ? 2 : 1);
        // A short name inside a run of other words is chance: "a Da na" is not Dana.
        if (core !== key && !near) continue;
        const before = /^[("“‘']+/.exec(said[0]!)?.[0] ?? "";
        const after = /(?:['’]s)?[.,!?;:)"”’]+$|['’]s$/.exec(said[size - 1]!)?.[0] ?? "";
        words.splice(at, size, `${before}${name}${after}`);
        settled.splice(at, size, true);
      }
    }
  }
  const parts = [...new Set(people.flatMap((name) => name.split(/\s+/)).filter((part) => bare(part).length >= 6))];
  return words.map((word, at) => {
    const middle = at > 0 && !/[.!?:]["”]?$/.test(words[at - 1]!);
    if (settled[at] || !middle || !/^\p{Lu}/u.test(word)) return word;
    const [, core, end] = /^(.*?)((?:['’]s)?[.,!?;:)"”’]*)$/u.exec(word)!;
    const said = bare(core!);
    const found = parts.find((part) => bare(part) === said) ?? parts.find((part) => bare(part)[0] === said[0] && lettersApart(bare(part), said) <= (said.length >= 9 ? 2 : 1));
    return found ? `${found}${end}` : word;
  }).join(" ");
}

/** The names that go along with a recording, most useful first, within what a service accepts. */
export function namesHint(names: readonly string[], maxBytes = 850): string {
  const size = new TextEncoder();
  let hint = "";
  for (const name of new Set(names.map((entry) => entry.replace(/[\r\n,]+/g, " ").trim()).filter(Boolean))) {
    const next = hint ? `${hint}, ${name}` : `Names: ${name}`;
    if (size.encode(next).length > maxBytes) break;
    hint = next;
  }
  return hint;
}

/** On silence some services give back the hint as if it had been said: three or more names in a row, in the hint's own order. */
export function isHintEcho(text: string, names: readonly string[]): boolean {
  const said = bare(text.replace(/^names:?/i, ""));
  if (!said) return false;
  for (let from = 0; from < names.length; from++) {
    let run = "";
    for (let to = from; to < names.length && run.length < said.length; to++) {
      run += bare(names[to]!);
      if (run === said && to - from >= 2) return true;
    }
  }
  // The same names in another order, one after the other and nothing else.
  const known = new Set(names.map(bare));
  const parts = text.split(/,|;|\n/).map(bare).filter(Boolean);
  if (parts.length >= 3 && parts.every((part) => known.has(part))) return true;
  return /^names:/i.test(text.trim());
}

const INVENTED = new Set(["you", "bye", "bye bye", "thank you for watching", "thanks for watching", "please subscribe", "subtitles by the amaraorg community", "silence", "music", "applause", "no speech"]);
/** What speech models write for a hum or an empty room. */
export function isNoise(text: string): boolean {
  const said = text.replace(/\[[^\]]*\]|\([^)]*\)|♪/g, "").toLowerCase().replace(/[^\p{L}\p{N} ]/gu, "").trim();
  return said === "" || INVENTED.has(said);
}

/** Without a model: fillers out, a capital at the start. Nothing else is touched. */
export function lightlyTidied(text: string): string {
  const out = text.replace(/(^|[\s,])(?:u+m+|u+h+m*|e+r+m*|h+m+)(?=[\s,.!?]|$),?/gi, "$1").replace(/\s+,/g, ",").replace(/^[\s,]+/, "").replace(/\s{2,}/g, " ").trim();
  return out && out[0]!.toUpperCase() + out.slice(1);
}

/**
 * Whether a tidied text is still what was said. A model that answered the
 * dictated question, or added something, brings many words nobody spoke: then
 * the spoken words are used as they are.
 */
export function keepsWhatWasSaid(said: string, tidied: string): boolean {
  const list = (text: string) => text.toLowerCase().split(/[^\p{L}\p{N}']+/u).filter(Boolean);
  const spoken = list(said);
  const written = list(tidied);
  if (written.length === 0) return spoken.length === 0;
  if (written.length > spoken.length * 1.25 + 3) return false;
  const known = new Set(spoken);
  const strange = written.filter((word) => !known.has(word) && !/^\d/.test(word) && !spoken.some((other) => word.length > 3 && lettersApart(word, other) <= 2));
  return strange.length <= Math.max(1, Math.floor(written.length * 0.25));
}

/** The text before the cursor decides whether a space is needed first. */
export const joinedAt = (before: string, text: string): string => (before === "" || /[\s(\[“"'‘/@]$/.test(before) || /^[\s.,!?;:)]/.test(text) ? text : ` ${text}`);
