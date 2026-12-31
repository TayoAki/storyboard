/**
 * The styling an email may keep. Properties and values are both on lists;
 * a value that is not understood completely is left out. Nothing here can
 * load anything, move things over each other, or hide them.
 */
export type Rgb = [number, number, number];

const NAMES: Record<string, Rgb> = {
  black: [0, 0, 0], white: [255, 255, 255], red: [255, 0, 0], green: [0, 128, 0], blue: [0, 0, 255], yellow: [255, 255, 0], orange: [255, 165, 0], purple: [128, 0, 128],
  gray: [128, 128, 128], grey: [128, 128, 128], silver: [192, 192, 192], maroon: [128, 0, 0], navy: [0, 0, 128], teal: [0, 128, 128], olive: [128, 128, 0], lime: [0, 255, 0],
  aqua: [0, 255, 255], cyan: [0, 255, 255], fuchsia: [255, 0, 255], magenta: [255, 0, 255], pink: [255, 192, 203], brown: [165, 42, 42], gold: [255, 215, 0], crimson: [220, 20, 60],
  darkblue: [0, 0, 139], darkgreen: [0, 100, 0], darkred: [139, 0, 0], darkgray: [169, 169, 169], darkgrey: [169, 169, 169], dimgray: [105, 105, 105], dimgrey: [105, 105, 105],
  lightgray: [211, 211, 211], lightgrey: [211, 211, 211], lightblue: [173, 216, 230], lightyellow: [255, 255, 224], whitesmoke: [245, 245, 245], ivory: [255, 255, 240], beige: [245, 245, 220],
  indigo: [75, 0, 130], violet: [238, 130, 238], tomato: [255, 99, 71], coral: [255, 127, 80], steelblue: [70, 130, 180], royalblue: [65, 105, 225], dodgerblue: [30, 144, 255], slategray: [112, 128, 144],
};

/** A colour as red, green and blue. "transparent" for one that cannot be seen, null for one that is not understood. */
export function parseColor(raw: string): Rgb | "transparent" | null {
  const text = raw.trim().toLowerCase();
  if (text === "transparent") return "transparent";
  if (Object.hasOwn(NAMES, text)) return NAMES[text]!;
  const hex = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/.exec(text)?.[1];
  if (hex) {
    const full = hex.length <= 4 ? [...hex].map((digit) => digit + digit).join("") : hex;
    const part = (index: number) => parseInt(full.slice(index, index + 2), 16);
    return full.length === 8 && part(6) < 60 ? "transparent" : [part(0), part(2), part(4)];
  }
  const rgb = /^rgba?\(\s*(\d{1,3})\s*[, ]\s*(\d{1,3})\s*[, ]\s*(\d{1,3})\s*(?:[,/]\s*(\d*\.?\d+)(%?)\s*)?\)$/.exec(text);
  if (!rgb) return null;
  const alpha = rgb[4] === undefined ? 1 : Number(rgb[4]) / (rgb[5] ? 100 : 1);
  if (alpha < 0.25) return "transparent";
  return [rgb[1], rgb[2], rgb[3]].map((part) => Math.min(255, Number(part))) as Rgb;
}

export const colorText = ([r, g, b]: Rgb) => `#${[r, g, b].map((part) => part.toString(16).padStart(2, "0")).join("")}`;
const light = (color: Rgb) => {
  const [r, g, b] = color.map((part) => (part / 255 <= 0.03928 ? part / 255 / 12.92 : ((part / 255 + 0.055) / 1.055) ** 2.4)) as Rgb;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
/** 1 for the same colour, 21 for black on white. */
export function contrast(a: Rgb, b: Rgb): number {
  const [high, low] = [light(a), light(b)].sort((x, y) => y - x) as [number, number];
  return (high + 0.05) / (low + 0.05);
}
export const readableOn = (background: Rgb): Rgb => (light(background) > 0.35 ? [17, 17, 17] : [255, 255, 255]);

/** Splits "a: b; c: d", minding quotes and brackets. Later ones win, as in a browser. */
export function parseStyle(style: string): Map<string, string> {
  const found = new Map<string, string>();
  const text = style.slice(0, 5000).replace(/\/\*[\s\S]*?(\*\/|$)/g, " ");
  let start = 0;
  let quote = "";
  let depth = 0;
  for (let at = 0; at <= text.length; at++) {
    const char = text[at] ?? ";";
    if (at < text.length) {
      if (quote) {
        if (char === quote) quote = "";
        continue;
      }
      if (char === '"' || char === "'") quote = char;
      else if (char === "(") depth++;
      else if (char === ")") depth = Math.max(0, depth - 1);
      if (char !== ";" || depth > 0 || quote) continue;
    }
    const declaration = text.slice(start, at);
    start = at + 1;
    const colon = declaration.indexOf(":");
    const name = declaration.slice(0, colon).trim().toLowerCase();
    if (colon > 0 && /^[a-z-]{2,40}$/.test(name)) found.set(name, declaration.slice(colon + 1).replace(/!\s*important\s*$/i, "").trim().toLowerCase());
  }
  return found;
}

const UNIT: Record<string, number> = { px: 1, pt: 4 / 3, em: 16, rem: 16, ex: 8, ch: 8, in: 96, cm: 37.8, mm: 3.78, "": 1 };
/** A length in pixels, or null when it is not a plain, positive one. A percentage gives null too. */
export function pixels(value: string): number | null {
  const match = /^(\d{1,5}(?:\.\d{1,4})?|\.\d{1,4})(px|pt|em|rem|ex|ch|in|cm|mm)?$/.exec(value);
  return match ? Number(match[1]) * UNIT[match[2] ?? ""]! : null;
}
const isLength = (value: string, max = 1500) => {
  if (/^\d{1,3}(\.\d{1,4})?%$/.test(value)) return parseFloat(value) <= 100;
  const size = pixels(value);
  // Without a unit only 0 is a length.
  return size !== null && size <= max && (size === 0 || /[a-z]$/.test(value));
};
const all = (value: string, ok: (part: string) => boolean, max = 4) => {
  const list = value.split(/\s+/);
  return list.length <= max && list.every(ok);
};
const oneOf = (...words: string[]) => (value: string) => words.includes(value);
const LINE = oneOf("none", "solid", "dashed", "dotted", "double", "hidden", "ridge", "groove", "inset", "outset");
const isColor = (value: string) => Array.isArray(parseColor(value));

const box = (value: string) => all(value, (part) => isLength(part, 200));
const spaced = (value: string) => all(value, (part) => part === "auto" || isLength(part, 200));
const border = (value: string) => all(value.replace(/\s*,\s*/g, ","), (part) => LINE(part) || isColor(part) || isLength(part, 40) || part === "thin" || part === "medium" || part === "thick", 3);

/** Everything an email may set, and how each value is checked. Colours, backgrounds and fonts are handled apart. */
const ALLOWED: Record<string, (value: string) => boolean> = {
  "font-weight": (value) => /^(normal|bold|bolder|lighter|[1-9]00)$/.test(value),
  "font-style": oneOf("normal", "italic", "oblique"),
  "text-align": oneOf("left", "right", "center", "justify", "start", "end"),
  "text-decoration": oneOf("none", "underline", "line-through"),
  "text-transform": oneOf("none", "uppercase", "lowercase", "capitalize"),
  "vertical-align": oneOf("top", "middle", "bottom", "baseline", "sub", "super", "text-top", "text-bottom"),
  "white-space": oneOf("normal", "nowrap", "pre", "pre-wrap", "pre-line"),
  "word-break": oneOf("normal", "break-all", "break-word", "keep-all"),
  "line-height": (value) => (/^\d(\.\d{1,3})?$/.test(value) ? Number(value) >= 0.8 : value === "normal" || (/^\d{2,3}(\.\d+)?%$/.test(value) ? parseFloat(value) >= 80 : (pixels(value) ?? 0) >= 9 && isLength(value, 200))),
  "letter-spacing": (value) => value === "normal" || isLength(value, 10),
  padding: box, "padding-top": box, "padding-right": box, "padding-bottom": box, "padding-left": box,
  margin: spaced, "margin-top": spaced, "margin-right": spaced, "margin-bottom": spaced, "margin-left": spaced,
  border, "border-top": border, "border-right": border, "border-bottom": border, "border-left": border,
  "border-width": box, "border-style": (value) => all(value, LINE), "border-color": (value) => all(value, isColor),
  "border-radius": box, "border-collapse": oneOf("collapse", "separate"), "border-spacing": (value) => all(value, (part) => isLength(part, 50), 2),
  width: (value) => value === "auto" || isLength(value), "max-width": (value) => value === "none" || isLength(value), "min-width": (value) => isLength(value, 600),
  height: (value) => value === "auto" || isLength(value, 1000),
  "list-style-type": oneOf("none", "disc", "circle", "square", "decimal", "lower-alpha", "upper-alpha", "lower-roman", "upper-roman"),
  display: oneOf("block", "inline", "inline-block", "table", "table-row", "table-cell", "inline-table", "list-item"),
  float: oneOf("left", "right", "none"), clear: oneOf("left", "right", "both", "none"), direction: oneOf("ltr", "rtl"),
};

/** A list of font names, with nothing but names in it. */
export const cleanFonts = (value: string): string | null => {
  const names = value.split(",").map((name) => name.trim().replace(/^["']|["']$/g, "").trim()).filter(Boolean);
  if (names.length === 0 || names.length > 12 || !names.every((name) => /^[a-z0-9][a-z0-9 _-]{0,40}$/i.test(name))) return null;
  return names.map((name) => (/^[a-z-]+$/i.test(name) ? name : `'${name}'`)).join(", ");
};
export function cleanFontSize(value: string): string | null {
  if (/^(small|medium|large|x-large|xx-large|x-small|smaller|larger)$/.test(value)) return value;
  if (/^\d{2,3}(\.\d+)?%$/.test(value)) return parseFloat(value) >= 50 && parseFloat(value) <= 400 ? value : null;
  const size = pixels(value);
  return size !== null && size >= 6 && size <= 100 && /[a-z]$/.test(value) ? value : null;
}

const nothing = (value: string | undefined) => value !== undefined && /^0*\.?0*(px|pt|em|rem|%)?$/.test(value) && value !== "";

/** True when the styling keeps the content from being seen. (A tiny text size is handled apart: elements inside may set it again.) */
export function hides(css: Map<string, string>): boolean {
  const opacity = css.get("opacity");
  const clipped = /hidden|clip/.test(`${css.get("overflow") ?? ""} ${css.get("overflow-x") ?? ""} ${css.get("overflow-y") ?? ""}`);
  return (
    css.get("display") === "none" || css.get("visibility") === "hidden" || css.get("visibility") === "collapse" || css.get("mso-hide") === "all" ||
    (opacity !== undefined && parseFloat(opacity) < 0.1) ||
    (clipped && (nothing(css.get("max-height")) || nothing(css.get("height")) || nothing(css.get("width")) || nothing(css.get("max-width")))) ||
    /^-\d{3,}/.test(css.get("text-indent") ?? "") || (/absolute|fixed/.test(css.get("position") ?? "") && /-\d{3,}/.test(`${css.get("left") ?? ""} ${css.get("top") ?? ""}`)) ||
    /rect\(\s*0|inset\(\s*(50|100)%/.test(`${css.get("clip") ?? ""} ${css.get("clip-path") ?? ""}`)
  );
}

/** The declarations worth keeping, apart from colours. */
export function cleanDeclarations(css: Map<string, string>): string[] {
  const out: string[] = [];
  const font = /^(?:(?:normal|italic|oblique|small-caps)\s+)*(?:(bold|normal|[1-9]00)\s+)?(\d{1,3}(?:\.\d+)?(?:px|pt|em|%))(?:\s*\/\s*([\d.a-z%]+))?\s+(.{1,300})$/.exec(css.get("font") ?? "");
  const fonts = cleanFonts(css.get("font-family") ?? font?.[4] ?? "");
  const size = cleanFontSize(css.get("font-size") ?? font?.[2] ?? "");
  if (fonts) out.push(`font-family:${fonts}`);
  if (size) out.push(`font-size:${size}`);
  if (font?.[1] && !css.has("font-weight")) out.push(`font-weight:${font[1]}`);
  if (font?.[3] && !css.has("line-height") && ALLOWED["line-height"]!(font[3])) out.push(`line-height:${font[3]}`);
  for (const [name, value] of css) if (Object.hasOwn(ALLOWED, name) && value.length <= 120 && ALLOWED[name]!(value)) out.push(`${name}:${value}`);
  return out;
}

/** The colour in "background" or "background-color". A picture named there is ignored. */
export function backgroundOf(css: Map<string, string>): Rgb | null {
  const plain = css.get("background-color");
  const short = (css.get("background") ?? "").replace(/url\([^)]*\)?/g, " ");
  for (const text of [plain, ...(short.match(/#[0-9a-f]{3,8}\b|rgba?\([^)]*\)|\b[a-z]+\b/g) ?? [])]) {
    const color = text ? parseColor(text) : null;
    if (Array.isArray(color)) return color;
  }
  return null;
}
