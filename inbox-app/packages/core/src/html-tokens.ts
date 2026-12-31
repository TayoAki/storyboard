/**
 * Cutting an email's HTML into tags and text. This is a reader for hostile
 * input, not a browser: where the two could disagree about where a tag ends,
 * it does not matter, because nothing of the input is ever passed on as it
 * is. Everything email-html.ts writes is written anew. Linear in the length
 * of the input, whatever the input.
 */
export type HtmlToken =
  | { type: "text"; text: string }
  | { type: "open"; name: string; attrs: Map<string, string>; selfClosing: boolean }
  | { type: "close"; name: string };

const NAMED: Record<string, string> = Object.fromEntries(
  ("amp:& lt:< gt:> quot:\" apos:' nbsp:\u00a0 iexcl:¡ cent:¢ pound:£ curren:¤ yen:¥ brvbar:¦ sect:§ uml:¨ copy:© ordf:ª laquo:« not:¬ shy:\u00ad reg:® macr:¯ deg:° plusmn:± sup2:² sup3:³ acute:´ micro:µ para:¶ middot:· cedil:¸ sup1:¹ ordm:º raquo:» " +
    "frac14:¼ frac12:½ frac34:¾ iquest:¿ Agrave:À Aacute:Á Acirc:Â Atilde:Ã Auml:Ä Aring:Å AElig:Æ Ccedil:Ç Egrave:È Eacute:É Ecirc:Ê Euml:Ë Igrave:Ì Iacute:Í Icirc:Î Iuml:Ï ETH:Ð Ntilde:Ñ Ograve:Ò Oacute:Ó Ocirc:Ô Otilde:Õ Ouml:Ö times:× Oslash:Ø " +
    "Ugrave:Ù Uacute:Ú Ucirc:Û Uuml:Ü Yacute:Ý THORN:Þ szlig:ß agrave:à aacute:á acirc:â atilde:ã auml:ä aring:å aelig:æ ccedil:ç egrave:è eacute:é ecirc:ê euml:ë igrave:ì iacute:í icirc:î iuml:ï eth:ð ntilde:ñ ograve:ò oacute:ó ocirc:ô otilde:õ ouml:ö " +
    "divide:÷ oslash:ø ugrave:ù uacute:ú ucirc:û uuml:ü yacute:ý thorn:þ yuml:ÿ OElig:Œ oelig:œ Scaron:Š scaron:š Yuml:Ÿ fnof:ƒ circ:ˆ tilde:˜ ensp:\u2002 emsp:\u2003 thinsp:\u2009 zwnj:\u200c zwj:\u200d lrm:\u200e rlm:\u200f ndash:– mdash:— lsquo:‘ rsquo:’ sbquo:‚ " +
    "ldquo:“ rdquo:” bdquo:„ dagger:† Dagger:‡ bull:• hellip:… permil:‰ prime:′ Prime:″ lsaquo:‹ rsaquo:› euro:€ trade:™ larr:← uarr:↑ rarr:→ darr:↓ harr:↔ minus:− le:≤ ge:≥ ne:≠ asymp:≈ infin:∞ hearts:♥ check:✓ star:☆ starf:★ " +
    "Tab:\t NewLine:\n colon:: sol:/ bsol:\\ lpar:( rpar:) period:. comma:, num:# excl:! equals:= quest:? commat:@ lowbar:_ percnt:% semi:; lsqb:[ rsqb:] lcub:{ rcub:} grave:` ast:* plus:+ dollar:$").split(" ").map((entry) => {
    const cut = entry.indexOf(":");
    return [entry.slice(0, cut), entry.slice(cut + 1)];
  }),
);
/** The entities that also work without their semicolon. The older ones only, as in browsers. */
const LOOSE = /^(amp|lt|gt|quot|nbsp|copy|reg|laquo|raquo|deg|pound|yen|cent|middot|eacute|egrave|agrave|uuml|ouml|auml|szlig)/;
const WINDOWS_1252 = "€\u0081‚ƒ„…†‡ˆ‰Š‹Œ\u008dŽ\u008f\u0090‘’“”•–—˜™š›œ\u009džŸ";

function fromCode(code: number): string {
  if (code >= 0x80 && code <= 0x9f) return WINDOWS_1252[code - 0x80]!;
  if (!Number.isFinite(code) || code === 0 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) return "\ufffd";
  return String.fromCodePoint(code);
}

/** "&amp;" to "&", once. An entity nobody knows stays as it is written. */
export function decodeEntities(text: string): string {
  if (!text.includes("&")) return text;
  return text.replace(/&(?:#[xX]([0-9a-fA-F]{1,8});?|#(\d{1,8});?|([A-Za-z][A-Za-z0-9]{1,30})(;?))/g, (whole, hex, dec, name, semi) => {
    if (hex) return fromCode(parseInt(hex, 16));
    if (dec) return fromCode(parseInt(dec, 10));
    if (semi) return Object.hasOwn(NAMED, name) ? NAMED[name]! : whole;
    const loose = LOOSE.exec(name)?.[0];
    return loose ? NAMED[loose]! + name.slice(loose.length) : whole;
  });
}

/** Content of these is never markup, up to their own closing tag. */
const RAW = new Set(["script", "style", "xmp", "iframe", "noembed", "noframes", "textarea", "title"]);
const SPACE = /[\t\n\f\r ]/;
/** Lower case for A to Z only, so that every character keeps its place. */
const asciiLower = (text: string) => text.replace(/[A-Z]+/g, (letters) => letters.toLowerCase());

export function* readHtml(source: string): Generator<HtmlToken> {
  const html = source.replace(/\u0000/g, "");
  const lower = asciiLower(html);
  const end = html.length;
  let at = 0;
  const seen = { noMoreEnds: false };
  while (at < end) {
    const next = html.indexOf("<", at);
    if (next === -1) {
      yield { type: "text", text: decodeEntities(html.slice(at)) };
      return;
    }
    if (next > at) yield { type: "text", text: decodeEntities(html.slice(at, next)) };
    const first = html[next + 1] ?? "";
    const closing = first === "/";
    if (!/[A-Za-z]/.test(closing ? (html[next + 2] ?? "") : first)) {
      if (first === "!" || first === "?" || closing) {
        at = skipDeclaration(html, next, seen);
        continue;
      }
      yield { type: "text", text: "<" };
      at = next + 1;
      continue;
    }
    let cursor = next + (closing ? 2 : 1);
    const nameStart = cursor;
    while (cursor < end && !SPACE.test(html[cursor]!) && html[cursor] !== "/" && html[cursor] !== ">") cursor++;
    const name = lower.slice(nameStart, cursor);
    const tag = readAttributes(html, lower, cursor);
    // A tag that never ends takes the rest of the email with it, as in a browser.
    if (!tag) return;
    at = tag.end;
    if (closing) {
      yield { type: "close", name };
      continue;
    }
    yield { type: "open", name, attrs: tag.attrs, selfClosing: tag.selfClosing };
    if (name === "plaintext") return;
    if (RAW.has(name)) {
      const stop = closingTag(lower, name, at);
      if (stop === -1) return;
      at = stop;
    }
  }
}

/** The place of "</name" followed by the end of a name. */
function closingTag(lower: string, name: string, from: number): number {
  const wanted = `</${name}`;
  for (let at = lower.indexOf(wanted, from); at !== -1; at = lower.indexOf(wanted, at + 1)) {
    const after = lower[at + wanted.length] ?? "";
    if (after === ">" || after === "/" || SPACE.test(after)) return at;
  }
  return -1;
}

/** Comments, doctypes, processing instructions and other things that are not shown. Returns where they end. */
function skipDeclaration(html: string, at: number, seen: { noMoreEnds: boolean }): number {
  if (html.startsWith("<!--", at)) {
    if (html.startsWith(">", at + 4)) return at + 5;
    if (html.startsWith("->", at + 4)) return at + 6;
    // Neither end is looked for twice over the same stretch: many comments must not each search the whole email.
    const plain = seen.noMoreEnds ? -1 : html.indexOf("-->", at + 4);
    if (plain === -1) seen.noMoreEnds = true;
    const odd = plain === -1 ? html.indexOf("--!>", at + 4) : html.slice(at + 4, plain + 1).indexOf("--!>") + at + 4;
    if (odd >= at + 4) return odd + 4;
    return plain === -1 ? html.length : plain + 3;
  }
  const close = html.indexOf(">", at);
  return close === -1 ? html.length : close + 1;
}

function readAttributes(html: string, lower: string, from: number): { attrs: Map<string, string>; selfClosing: boolean; end: number } | null {
  const attrs = new Map<string, string>();
  const end = html.length;
  let at = from;
  let selfClosing = false;
  while (at < end) {
    const char = html[at]!;
    if (char === ">") return { attrs, selfClosing, end: at + 1 };
    if (char === "/") {
      selfClosing = html[at + 1] === ">";
      at++;
      continue;
    }
    if (SPACE.test(char)) {
      at++;
      continue;
    }
    const nameStart = at;
    at++; // the first character belongs to the name even when it is "="
    while (at < end && !SPACE.test(html[at]!) && html[at] !== "/" && html[at] !== ">" && html[at] !== "=") at++;
    const name = lower.slice(nameStart, at);
    let look = at;
    while (look < end && SPACE.test(html[look]!)) look++;
    let value = "";
    if (html[look] === "=") {
      at = look + 1;
      while (at < end && SPACE.test(html[at]!)) at++;
      const quote = html[at];
      if (quote === '"' || quote === "'") {
        const close = html.indexOf(quote, at + 1);
        if (close === -1) return null;
        value = html.slice(at + 1, close);
        at = close + 1;
      } else {
        const start = at;
        while (at < end && !SPACE.test(html[at]!) && html[at] !== ">") at++;
        value = html.slice(start, at);
      }
    }
    // The first of two attributes of the same name counts.
    if (!attrs.has(name) && attrs.size < 100) attrs.set(name, decodeEntities(value));
  }
  return null;
}
