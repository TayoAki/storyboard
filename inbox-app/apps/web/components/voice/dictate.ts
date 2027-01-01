import { joinedAt, lightlyTidied, voiceCommands, withKnownNames } from "@app/core";
import { apiRequest } from "@/components/ui";
import { isTypingTarget } from "@/components/ui/keys";
import { report, runSentence } from "./flow";
import { reach } from "./registry";
import { hearOnce, quiet, tell, voiceInfo, working } from "./session";

/** Talking instead of typing, into whatever text box has the cursor. */
export type Box = HTMLInputElement | HTMLTextAreaElement | HTMLElement;
const plainBox = (box: Element): box is HTMLInputElement | HTMLTextAreaElement => box instanceof HTMLInputElement || box instanceof HTMLTextAreaElement;

/** The text box that has the cursor, if words may go into it. Never a password or a number. */
export function boxWithCursor(): Box | null {
  const box = document.activeElement;
  if (!(box instanceof HTMLElement) || !isTypingTarget(box as any) || box instanceof HTMLSelectElement) return null;
  if (plainBox(box) && (box.readOnly || box.disabled)) return null;
  return box instanceof HTMLInputElement && !["text", "search", "email", "url", ""].includes(box.type) ? null : box;
}
export function nameOf(box: Box): string {
  const label = box.getAttribute("aria-label") || (plainBox(box) ? box.labels?.[0]?.textContent : "") || box.getAttribute("placeholder") || "";
  return label.replace(/\s*[*(].*$/, "").trim().slice(0, 40) || "this box";
}

type Spot = { before: string; restore: () => boolean };
function spotIn(box: Box): Spot {
  if (plainBox(box)) {
    const [from, to] = [box.selectionStart ?? box.value.length, box.selectionEnd ?? box.value.length];
    return { before: box.value.slice(0, from), restore: () => { if (!box.isConnected) return false; box.focus(); try { box.setSelectionRange(from, to); } catch { /* an email field has no cursor to set */ } return true; } };
  }
  const selection = getSelection();
  // A click into the empty space below puts the cursor behind the signature: the first words belong above it.
  const empty = box.closest("[data-voice-writing]") !== null && box.textContent?.trim() !== "" && reach("writing")?.own() === "";
  if (empty) selection?.collapse(box.firstChild ?? box, 0);
  const range = selection?.rangeCount && box.contains(selection.anchorNode) ? selection.getRangeAt(0).cloneRange() : null;
  const head = range?.cloneRange();
  if (head) head.setStart(box, 0);
  return {
    before: head?.toString() ?? "",
    restore: () => {
      if (!box.isConnected) return false;
      box.focus();
      if (range && box.contains(range.startContainer)) { getSelection()?.removeAllRanges(); getSelection()?.addRange(range); }
      return true;
    },
  };
}

/** Said while writing, these are about the text and not part of it. */
function aboutTheText(heard: string): boolean {
  if (!reach("writing")) return false;
  const found = voiceCommands(heard, { now: new Date(), timezone: "UTC", writing: true });
  const one = found?.length === 1 ? found[0]! : null;
  return one?.do === "send" || one?.do === "undo" || (one?.do === "rewrite" && /^\W*(?:please )?(?:make|rewrite|rephrase) /i.test(one.how));
}

export async function dictate(box: Box): Promise<void> {
  const spot = spotIn(box);
  const line = box instanceof HTMLInputElement;
  const heard = await hearOnce({ into: `Into: ${nameOf(box)}` });
  if (!heard) return;
  const inMail = box.closest("[data-voice-writing]") !== null;
  if (inMail && aboutTheText(heard)) return report(await runSentence(heard, null));
  const { words, people, ai } = voiceInfo();
  let text = withKnownNames(heard, words, people);
  if (line) text = text.replace(/[.]$/, "").replace(/\s*\n\s*/g, " ");
  else if (ai && text.split(/\s+/).length >= 5) {
    working("Writing it down");
    const tidy = await apiRequest<{ text: string }>("/api/voice/write", { body: { task: "tidy", said: text } });
    text = tidy.ok ? tidy.data.text : lightlyTidied(text);
  } else text = lightlyTidied(text);
  if (!spot.restore()) {
    return void tell("The text box is gone, so your words went nowhere.", { tone: "bad", aloud: false, buttons: [{ label: "Copy them", main: true, press: () => { void navigator.clipboard?.writeText(text); quiet(); } }] });
  }
  // The browser's own way of typing: the page hears about it as from the keyboard, and its undo knows it.
  document.execCommand("insertText", false, joinedAt(spot.before, text));
  quiet();
}
