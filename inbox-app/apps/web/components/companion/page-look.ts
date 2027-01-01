/**
 * What is on the screen, as a numbered list the assistant can point at. Names
 * only: no field's contents, nothing from password fields, nothing of the
 * assistant's own panel. Numbers are good until the next look.
 */
export type SeenItem = { n: number; what: string; name: string; where: "menu" | "page" | "dialog" };
const MAX = 90;
const TARGETS = "a[href], button, input, select, textarea, summary, [role=button], [role=tab], [role=switch], [role=menuitem], h1, h2, h3";
let seen = new Map<number, HTMLElement>();

const clean = (text: string | null | undefined) => (text ?? "").replace(/\s+/g, " ").trim().slice(0, 80);

function nameOf(element: HTMLElement): string {
  const by = element.getAttribute("aria-labelledby")?.split(/\s+/).map((id) => document.getElementById(id)?.textContent).join(" ");
  const field = element instanceof HTMLInputElement || element instanceof HTMLSelectElement || element instanceof HTMLTextAreaElement;
  return clean(element.getAttribute("aria-label")) || clean(by) || (field ? clean(element.labels?.[0]?.textContent) || clean(element.getAttribute("placeholder")) : clean(element.innerText)) || clean(element.title);
}
function whatOf(element: HTMLElement): string {
  const role = element.getAttribute("role");
  if (role) return role;
  if (element instanceof HTMLInputElement) return element.type === "checkbox" || element.type === "radio" ? element.type : "field";
  const tag = element.tagName.toLowerCase();
  return { a: "link", button: "button", select: "choice", textarea: "field", summary: "button" }[tag] ?? "heading";
}
function visible(element: HTMLElement): boolean {
  const box = element.getBoundingClientRect();
  return box.width > 1 && box.height > 1 && element.checkVisibility({ checkVisibilityCSS: true, checkOpacity: true }) && !element.closest("[data-companion], [aria-hidden=true], [inert]");
}

export function lookAtPage(): { address: string; title: string; items: SeenItem[]; more: number } {
  const dialog = [...document.querySelectorAll<HTMLElement>("dialog[open], [role=dialog]")].filter((entry) => !entry.closest("[data-companion]")).at(-1);
  const found = [...(dialog ?? document).querySelectorAll<HTMLElement>(TARGETS)].filter((element) => visible(element) && nameOf(element));
  // The page itself first, then the menu: a long menu must not push the page out of the list.
  const inMenu = (element: HTMLElement) => Boolean(element.closest("nav, .ui-sidebar"));
  const ordered = [...found.filter((element) => !inMenu(element)), ...found.filter(inMenu)];
  seen = new Map();
  const items = ordered.slice(0, MAX).map((element, index) => {
    const n = index + 1;
    seen.set(n, element);
    return { n, what: whatOf(element), name: nameOf(element), where: dialog ? ("dialog" as const) : inMenu(element) ? ("menu" as const) : ("page" as const) };
  });
  return { address: location.pathname + location.search, title: clean(document.querySelector("h1")?.textContent) || document.title, items, more: Math.max(0, ordered.length - MAX) };
}

/** The element behind a number, if it is still there. */
export function seenElement(n: number): HTMLElement | null {
  const element = seen.get(n);
  return element?.isConnected && visible(element) ? element : null;
}
