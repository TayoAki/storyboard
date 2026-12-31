import { backgroundOf, cleanDeclarations, cleanFonts, colorText, contrast, hides, parseColor, parseStyle, pixels, readableOn, type Rgb } from "./email-css";
import { linkTarget, linkWarnings, type EmailLink, type LinkTarget } from "./email-links";
import { readHtml } from "./html-tokens";

/**
 * Making the HTML of an email safe to show.
 *
 * The rule that carries the safety: nothing of the input is copied to the
 * output. The input is read (html-tokens.ts), and a new document is written
 * from a fixed list of plain tags, a fixed list of attributes whose values are
 * checked one by one, and text in which every special character is escaped. So
 * it does not matter whether this reader and a browser understand a malformed
 * email the same way: whatever was read, only these harmless pieces can come
 * out. A test holds the output against that grammar for thousands of mangled
 * inputs.
 *
 * There are no links and no outside addresses in the output at all. Links are
 * numbered and returned beside it; outside pictures are returned as a list and
 * put in only as data the server has fetched and checked (`pictures`).
 *
 * Second line of defence, in case this is wrong: email-frame.ts.
 */
export const REMOVED_KINDS = ["script", "handler", "form", "frame", "redirect", "base", "stylesheet", "drawing", "media", "hidden", "address", "tracker"] as const;
export type RemovedKind = (typeof REMOVED_KINDS)[number];

export type CleanEmail = {
  /** Safe to put in the frame, and only there. */
  html: string;
  links: EmailLink[];
  /** Outside pictures the email asks for, each address once. Nothing has been loaded. */
  remotePictures: string[];
  /** What was taken out, by kind. */
  removed: Partial<Record<RemovedKind, number>>;
  /** The email was too long to show in full. */
  cut: boolean;
};

export const EMAIL_HTML_LIMITS = { input: 1_500_000, pieces: 60_000, depth: 80, open: 400, links: 300, pictures: 60 } as const;

const KEEP = new Set(
  ("p div span br hr b strong i em u s strike del ins small big sub sup h1 h2 h3 h4 h5 h6 ul ol li dl dt dd blockquote pre code tt kbd samp center table caption colgroup col thead tbody tfoot tr td th " +
    "abbr address cite q figure figcaption section article header footer main nav aside wbr").split(" "),
);
const VOID = new Set(["br", "hr", "wbr", "col", "img"]);
/** Left out together with everything in them. */
const DROP: Record<string, RemovedKind | null> = {
  script: "script", style: "stylesheet", iframe: "frame", xmp: null, noembed: null, noframes: null, textarea: "form", title: null, svg: "drawing", math: "drawing", object: "media", applet: "media",
  audio: "media", video: "media", canvas: "media", template: null, select: "form", datalist: "form", plaintext: null,
};
/** Left out, without their content being lost. */
const COUNT: Record<string, RemovedKind> = { form: "form", input: "form", button: "form", frame: "frame", frameset: "frame", base: "base", link: "stylesheet", embed: "media", source: "media", bgsound: "media" };
const BLOCK = new Set("p div h1 h2 h3 h4 h5 h6 ul ol dl blockquote pre center table hr address figure section article header footer main nav aside".split(" "));
const CELL = new Set(["td", "th", "caption"]);
const TABLE = new Set(["table", "thead", "tbody", "tfoot", "tr", "td", "th", "caption", "colgroup"]);
/** What an opening tag closes first, and where that search stops. */
const CLOSES: Record<string, [close: string[], stop: string[]]> = {
  li: [["li"], ["ul", "ol", "td", "th"]], dt: [["dt", "dd"], ["dl", "td"]], dd: [["dt", "dd"], ["dl", "td"]],
  tr: [["tr"], ["table"]], td: [["td", "th"], ["tr", "table"]], th: [["td", "th"], ["tr", "table"]],
  thead: [["thead", "tbody", "tfoot"], ["table"]], tbody: [["thead", "tbody", "tfoot", "tr"], ["table"]], tfoot: [["thead", "tbody", "tfoot", "tr"], ["table"]],
};

const INVISIBLE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069\ufeff\ufffe\uffff]/g;
/** Text that can stand anywhere in a document, attribute values included. */
export const escapeHtml = (text: string) =>
  text.replace(INVISIBLE, "").replace(/\p{Cs}/gu, "\ufffd").replace(/[&<>"'`]/g, (char) => `&#${char.charCodeAt(0)};`);

type Open = { name: string; out: string | null; fg: Rgb; bg: Rgb; /** Text here is too small to see; an element inside may set a size again. */ tiny: boolean; hidden: boolean; link?: { target: LinkTarget; text: string } | undefined };
type Options = { /** Pictures that were fetched and checked: address to "data:image/…" (from `dataPicture`). */ pictures?: ReadonlyMap<string, string> };

const WHITE: Rgb = [255, 255, 255];
const BLACK: Rgb = [17, 17, 17];

const number = (value: string | undefined, max: number) => (value !== undefined && /^\s*\d{1,5}(\.\d+)?\s*(px)?\s*$/i.test(value) ? Math.min(max, Math.round(parseFloat(value))) : null);
const extent = (value: string | undefined, max: number) => (value !== undefined && /^\s*\d{1,3}(\.\d+)?\s*%\s*$/.test(value) ? `${Math.min(100, Math.round(parseFloat(value)))}%` : number(value, max));

/** Bytes that a picture of each allowed type starts with, in base64. */
const PICTURE = /^data:image\/(?:png;base64,iVBORw0KGgo|jpeg;base64,\/9j\/|gif;base64,R0lGOD[dl]h|webp;base64,UklGR)[A-Za-z0-9+/]*={0,2}$/;
export const MAX_PICTURE_TEXT = 4_000_000;
/** A picture as this app writes it: one of four types, with content that starts as that type does. Null for anything else. */
export function dataPicture(raw: string): string | null {
  if (raw.length > MAX_PICTURE_TEXT) return null;
  const text = raw.replace(/\s+/g, "").replace(/^data:image\/jpg;/i, "data:image/jpeg;").replace(/^data:image\/(png|jpeg|gif|webp);base64,/i, (head) => head.toLowerCase());
  return PICTURE.test(text) ? text : null;
}

export function cleanEmailHtml(source: string, options: Options = {}): CleanEmail {
  let cut = source.length > EMAIL_HTML_LIMITS.input;
  const out: string[] = [];
  const stack: Open[] = [];
  const links: EmailLink[] = [];
  const pictures: string[] = [];
  const removed: Partial<Record<RemovedKind, number>> = {};
  const note = (kind: RemovedKind | null) => { if (kind) removed[kind] = (removed[kind] ?? 0) + 1; };
  const top = () => stack[stack.length - 1];
  let hidden = 0;
  /** The links being read: a link inside a table inside a link gives two. */
  const inLinks: { target: LinkTarget; text: string }[] = [];
  let dropping: { name: string; depth: number } | null = null;

  const pop = () => {
    const open = stack.pop()!;
    if (open.hidden) hidden--;
    if (open.link) {
      inLinks.splice(inLinks.indexOf(open.link), 1);
      endLink(open.link.target, open.link.text);
    }
    if (open.out) out.push(`</${open.out}>`);
  };
  /** Closes the nearest of `names`, unless one of `stops` comes first. */
  const closeNearest = (names: string[], stops: string[]) => {
    for (let at = stack.length - 1; at >= 0; at--) {
      const { name } = stack[at]!;
      if (names.includes(name)) {
        while (stack.length > at) pop();
        return true;
      }
      if (stops.includes(name)) return false;
    }
    return false;
  };
  const endLink = (target: LinkTarget, text: string) => {
    const words = text.replace(/\s+/g, " ").trim().slice(0, 200);
    const warnings = linkWarnings(target, words);
    const known = links.find((link) => link.target === target.target && link.warnings.join() === warnings.join());
    if (!known && links.length >= EMAIL_HTML_LIMITS.links) return;
    const link = known ?? { n: links.length + 1, kind: target.kind, text: words, target: target.target, host: target.host, warnings };
    if (!known) links.push(link);
    out.push(`<span class="n">[${link.n}]</span>`);
    if (warnings.length > 0) out.push(`<span class="w">${escapeHtml(`goes to ${link.host}`)}</span>`);
  };
  const say = (text: string) => {
    if (hidden > 0 || !text) return;
    if (top()?.tiny && text.trim()) return note("hidden");
    out.push(escapeHtml(text));
    for (const link of inLinks) if (link.text.length < 400) link.text += text.slice(0, 400);
  };

  for (const token of readHtml(cut ? source.slice(0, EMAIL_HTML_LIMITS.input) : source)) {
    if (out.length > EMAIL_HTML_LIMITS.pieces) {
      cut = true;
      break;
    }
    if (dropping) {
      if (token.type === "open" && token.name === dropping.name && !token.selfClosing) dropping.depth++;
      else if (token.type === "close" && token.name === dropping.name && --dropping.depth === 0) dropping = null;
      continue;
    }
    if (token.type === "text") {
      say(token.text);
      continue;
    }
    const { name } = token;
    if (token.type === "close") {
      if (name === "p" && !stack.some((open) => open.name === "p")) continue;
      closeNearest([name], TABLE.has(name) ? (name === "table" ? [] : ["table"]) : ["td", "th", "table"]);
      continue;
    }

    const { attrs } = token;
    for (const attribute of attrs.keys()) if (/^on/.test(attribute)) note("handler");
    if (Object.hasOwn(DROP, name)) {
      note(DROP[name]!);
      if (!(token.selfClosing && (name === "svg" || name === "math"))) dropping = { name, depth: 1 };
      continue;
    }
    if (name === "meta") {
      if (/refresh/i.test(attrs.get("http-equiv") ?? "")) note("redirect");
      continue;
    }
    if (Object.hasOwn(COUNT, name)) note(COUNT[name]!);
    if (name === "a" || name === "area") {
      closeNearest(["a"], ["td", "th", "table"]);
      if (name === "area") continue;
    }
    if (BLOCK.has(name)) closeNearest(["p"], ["td", "th", "table", "li", "blockquote", "div"]);
    if (Object.hasOwn(CLOSES, name)) closeNearest(...CLOSES[name]!);

    const css = parseStyle(attrs.get("style") ?? "");
    const parent = top();
    const isHidden = attrs.has("hidden") || hides(css);
    if (name === "img") {
      if (hidden === 0) picture(attrs, css, isHidden);
      continue;
    }
    const known = KEEP.has(name) || name === "a" || name === "font";
    if (!known && !isHidden && css.size === 0) continue; // an unknown tag without styling means nothing here

    // Colours are worked out against what is behind them, so that no text can hide in its background.
    const bgAttr = attrs.get("bgcolor");
    const bgFound = backgroundOf(css) ?? (bgAttr ? asRgb(bgAttr) : null);
    const bg = bgFound ?? parent?.bg ?? WHITE;
    const wanted = parseColor(css.get("color") ?? (name === "font" ? (attrs.get("color") ?? "") : ""));
    let fg = Array.isArray(wanted) ? wanted : (parent?.fg ?? BLACK);
    const unreadable = wanted === "transparent" || contrast(fg, bg) < 1.6;
    if (unreadable) fg = readableOn(bg);

    if (VOID.has(name)) {
      if (hidden === 0 && !isHidden) {
        out.push(name === "hr" ? "<hr>" : name === "col" ? `<col${attribute("width", extent(attrs.get("width"), 1500))}>` : `<${name}>`);
        if (name === "br") for (const link of inLinks) link.text += " ";
      }
      continue;
    }
    if (stack.length >= EMAIL_HTML_LIMITS.open) {
      // Nested beyond all reason. The wrapper is ignored; if it hides something, that is left out as a whole.
      if (isHidden) dropping = { name, depth: 1 };
      continue;
    }
    if (isHidden) {
      if (hidden === 0) note("hidden");
      hidden++;
    }
    let tag: string | null = null;
    let link: Open["link"];
    if (hidden === 0 && stack.length < EMAIL_HTML_LIMITS.depth) {
      const style = cleanDeclarations(css);
      if (bgFound) style.push(`background-color:${colorText(bg)}`);
      if (Array.isArray(wanted) || unreadable) style.push(`color:${colorText(fg)}`);
      let own = "";
      if (name === "a") {
        tag = "span";
        own = ' class="l"';
        const target = linkTarget(attrs.get("href") ?? "");
        if (target === null) note("address");
        if (target) link = { target, text: "" };
        else own = "";
      } else if (name === "font") {
        tag = "span";
        const face = cleanFonts((attrs.get("face") ?? "").toLowerCase());
        const size = /^[1-7]$/.test(attrs.get("size") ?? "") ? [10, 13, 16, 18, 24, 32, 48][Number(attrs.get("size")) - 1] : null;
        if (face && !css.has("font-family")) style.push(`font-family:${face}`);
        if (size && !css.has("font-size")) style.push(`font-size:${size}px`);
      } else {
        tag = KEEP.has(name) ? name : "span";
        own = attributesOf(tag, attrs);
      }
      out.push(`<${tag}${own}${style.length > 0 ? ` style="${escapeHtml(style.join(";"))}"` : ""}>`);
    }
    if (hidden === 0 && tag === null && name === "a") note("address");
    if (link) inLinks.push(link);
    const size = css.has("font-size") ? pixels(css.get("font-size")!) : name === "font" && attrs.has("size") ? 16 : null;
    stack.push({ name, out: tag, fg, bg, tiny: size === null ? (parent?.tiny ?? false) : size < 3, hidden: isHidden, link });
  }
  while (stack.length > 0) pop();
  return { html: out.join(""), links, remotePictures: pictures, removed, cut };

  function picture(attrs: Map<string, string>, css: Map<string, string>, isHidden: boolean) {
    const src = (attrs.get("src") ?? "").replace(/[\t\n\r]/g, "").trim();
    const width = extent(attrs.get("width"), 1500) ?? cssExtent(css.get("width"));
    const height = extent(attrs.get("height"), 1500) ?? cssExtent(css.get("height"));
    // One or two pixels: not a picture but a way to be told that the email was opened.
    if (isHidden || (typeof width === "number" && width <= 2) || (typeof height === "number" && height <= 2)) return note("tracker");
    const words = (attrs.get("alt") ?? "").replace(/\s+/g, " ").trim().slice(0, 200);
    for (const link of inLinks) if (link.text.length < 400) link.text += words ? ` ${words} ` : "";
    let data: string | null = null;
    if (/^data:/i.test(src)) {
      data = dataPicture(src);
      if (!data) note("address");
    } else if (/^https?:\/\//i.test(src)) {
      const address = webPicture(src);
      if (!address) note("address");
      else {
        if (!pictures.includes(address) && pictures.length < EMAIL_HTML_LIMITS.pictures) pictures.push(address);
        const fetched = options.pictures?.get(address);
        data = fetched ? dataPicture(fetched) : null;
      }
    } else if (src && !/^cid:/i.test(src)) note("address");
    if (data) out.push(`<img src="${data}" alt="${escapeHtml(words)}"${attribute("width", width)}${typeof height === "number" ? attribute("height", height) : ""}>`);
    else out.push(`<span class="i">${words ? `[Picture: ${escapeHtml(words)}]` : "[Picture]"}</span>`);
  }
}

const cssExtent = (value: string | undefined) => {
  const size = value === undefined ? null : pixels(value);
  return size === null ? null : Math.min(1500, Math.round(size));
};
const asRgb = (value: string): Rgb | null => {
  const color = parseColor(/^[0-9a-f]{6}$/i.test(value.trim()) ? `#${value.trim()}` : value);
  return Array.isArray(color) ? color : null;
};
/** The address of an outside picture, in its normal form. */
function webPicture(src: string): string | null {
  try {
    const url = new URL(src);
    return (url.protocol === "https:" || url.protocol === "http:") && url.hostname && !url.username && !url.password && url.href.length <= 4000 ? url.href : null;
  } catch {
    return null;
  }
}

const attribute = (name: string, value: string | number | null | undefined) => (value === null || value === undefined ? "" : ` ${name}="${value}"`);

/** The attributes a tag may keep. Every value is a number, a word from a list, or a language code. */
function attributesOf(tag: string, attrs: Map<string, string>): string {
  const word = (name: string, list: string[]) => {
    const value = (attrs.get(name) ?? "").trim().toLowerCase();
    return attribute(name, list.includes(value) ? value : null);
  };
  let text = word("dir", ["ltr", "rtl", "auto"]);
  if (/^[a-z]{2,3}(-[a-z0-9]{2,8}){0,2}$/i.test(attrs.get("lang") ?? "")) text += attribute("lang", attrs.get("lang"));
  if (BLOCK.has(tag) || TABLE.has(tag)) text += word("align", ["left", "right", "center", "justify"]);
  if (tag === "table") text += attribute("width", extent(attrs.get("width"), 1500)) + attribute("border", number(attrs.get("border"), 10)) + attribute("cellpadding", number(attrs.get("cellpadding"), 50)) + attribute("cellspacing", number(attrs.get("cellspacing"), 50));
  if (CELL.has(tag)) {
    text += attribute("width", extent(attrs.get("width"), 1500)) + attribute("height", number(attrs.get("height"), 1000));
    for (const name of ["colspan", "rowspan"]) text += attribute(name, number(attrs.get(name), 50) || null);
  }
  if (TABLE.has(tag)) text += word("valign", ["top", "middle", "bottom", "baseline"]);
  if (tag === "ol") text += attribute("start", number(attrs.get("start"), 9999)) + (/^[1aAiI]$/.test(attrs.get("type") ?? "") ? attribute("type", attrs.get("type")) : "");
  return text;
}

/** The text a reader of the HTML would see: for an email that was sent without a text version. Hidden parts are left out. */
export function emailHtmlToText(source: string): string {
  const { html, links } = cleanEmailHtml(source);
  const text = html
    .replace(/<span class="w">[^<]*<\/span>/g, "")
    .replace(/<span class="n">\[(\d+)\]<\/span>/g, (_all, n) => {
      const link = links[Number(n) - 1];
      return !link || link.text === link.target || link.text === link.host ? "" : ` (${link.target.replace(/&/g, "&#38;").replace(/</g, "&#60;")})`;
    })
    .replace(/[ \t\r\n]+/g, " ")
    .replace(/<li[^>]*>/g, "\n- ").replace(/<\/t[dh]>/g, " ").replace(/<(br|hr|\/tr|\/li|tr)[^>]*>/g, "\n")
    .replace(/<\/?(p|div|h[1-6]|ul|ol|dl|dt|dd|blockquote|pre|center|table|address|figure|section|article|header|footer|main|nav|aside)( [^>]*)?>/g, "\n\n")
    .replace(/<[^>]*>/g, "");
  return text.replace(/&#(\d+);/g, (_all, code) => String.fromCodePoint(Number(code))).replace(/\u00a0/g, " ").replace(/[ \t]*\n[ \t]*/g, "\n").replace(/ {2,}/g, " ").replace(/\n{3,}/g, "\n\n").trim();
}
