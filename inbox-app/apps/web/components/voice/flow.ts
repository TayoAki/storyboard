import { voiceCommands, withKnownNames, type VoiceCommand, type VoicePlace } from "@app/core";
import { apiRequest } from "@/components/ui";
import type { ThreadData } from "@/components/mail/types";
import { splitQuoted } from "@/components/mail/body";
import { askAssistant, reach, type VoiceScreen, type VoiceWriting } from "./registry";
import { quiet, tell, voiceInfo, working } from "./session";
import { say } from "./speech";

/**
 * What happens with a spoken sentence: a known command is carried out with the
 * same functions as the buttons, anything else is a question for the assistant.
 * No model is asked what to do. What needs a press by hand still does: this
 * only ever reaches what the open screen offers.
 */
type Setting = { push: (href: string) => void; screens: { label: string; href: string }[]; /** There is an assistant on this page. */ assistant: boolean; showExamples: () => void };
let setting: Setting = { push: () => {}, screens: [], assistant: false, showExamples: () => {} };
export const setUpVoice = (next: Setting) => { setting = next; };
export const showExamples = () => setting.showExamples();

export type Outcome = { text: string; tone?: "ok" | "bad" | "ask"; examples?: boolean; /** The screen says it with a note of its own, so that the bar only says it aloud. */ noted?: true; /** The bar already shows what there is to show. */ shown?: true };
const no = (text: string, examples = false): Outcome => ({ text, tone: "bad", examples });
/** Until the page has drawn the last change. */
const settled = () => new Promise((resolve) => setTimeout(resolve, 90));
const named = (text: string) => withKnownNames(text, voiceInfo().words, voiceInfo().people);
const NOTHING = "No email is open or highlighted.";

// ---- An answer from a few words, and changes to it.

let before: { writing: string; text: string } | null = null;
const keyOf = (writing: VoiceWriting) => `${writing.threadId ?? ""}|${writing.to().join(",")}`;
async function put(writing: VoiceWriting, text: string): Promise<void> {
  before = { writing: keyOf(writing), text: writing.own() };
  asked = null;
  writing.setOwn(text);
  await settled();
}

/** "tell her Friday works" without an AI: only what was said, as said. */
const bareAnswer = (said: string) => {
  const text = said.replace(/^(?:tell|let) \S+(?: know)?,?(?: that)? /i, "").replace(/^(?:say|reply)(?: that)? /i, "").trim();
  return `${text[0]?.toUpperCase() ?? ""}${text.slice(1)}${/[.!?]$/.test(text) ? "" : "."}`;
};

/** Writes the answer a person asked for into the box for it. It is never sent from here. */
export async function writeAnswer(said: string, who: string | null): Promise<Outcome> {
  const screen = reach("screen");
  const open = reach("writing");
  const about = screen?.about() ?? null;
  const threadId = about?.threadId ?? open?.threadId ?? null;
  if (!threadId) return no(NOTHING);
  // "Tell Siobhan …" while Maria's email is open is not an answer to Maria.
  if (who && about) {
    const first = named(`Ask ${who}`).slice(4).toLowerCase();
    if (!about.people.some((person) => person.toLowerCase().split(/[^\p{L}'’-]+/u).includes(first) || person.toLowerCase().startsWith(first))) {
      if (!setting.assistant || screen?.round) return no(`This email is from ${about.people[0] ?? "somebody else"}, not ${who}. Nothing was written.`);
      askAssistant(said);
      return { text: "" };
    }
  }
  working("Writing it");
  if (!open || (open.threadId !== null && open.threadId !== threadId)) {
    if (!screen?.answer) return no("This cannot be answered here.");
    screen.answer();
  }
  const text = voiceInfo().ai ? apiRequest<{ text: string }>("/api/voice/write", { body: { task: "reply", said: named(said), threadId } }) : null;
  let writing: VoiceWriting | null = null;
  for (let tries = 0; tries < 100 && !writing; tries++) {
    await settled();
    const found = reach("writing");
    if (found && (found.threadId === threadId || found === open)) writing = found;
  }
  if (!writing) return no("The box for the answer did not open. Press Reply and try again.");
  const answer = await text;
  if (answer && !answer.ok) return no(answer.error);
  await put(writing, answer ? answer.data.text : bareAnswer(named(said)));
  return { text: answer ? "Here is your answer. Say “send it”, or what to change." : "Your words are in the answer. Connect an AI to have them written out." };
}

async function rewrite(how: string): Promise<Outcome> {
  const writing = reach("writing");
  if (!writing) return no("Nothing is being written.");
  const text = writing.own().trim();
  if (!text) return no("There is nothing written yet.");
  if (!voiceInfo().ai) return no("Changing a text by voice needs an AI, and none is connected to this server yet.");
  working("Changing it");
  const answer = await apiRequest<{ text: string }>("/api/voice/write", { body: { task: "rewrite", how: named(how), text } });
  if (!answer.ok) return no(answer.error);
  // They went on typing while it was being changed: theirs wins.
  if (reach("writing")?.own().trim() !== text) return no("The text changed in the meantime, so I left it alone.");
  await put(writing, answer.data.text);
  return { text: "Changed. Say “undo that” for the one before." };
}

// ---- Sending takes two: what will go to whom, and then a yes.

let asked: { mark: string; until: number } | null = null;
const markOf = (writing: VoiceWriting) => JSON.stringify([writing.to(), writing.own()]);
const people = (to: string[]) => (to.length <= 2 ? to.join(" and ") : `${to.slice(0, 2).join(", ")} and ${to.length - 2} more`);

export function askToSend(): Outcome {
  const writing = reach("writing");
  if (!writing) return no("Nothing is being written.");
  if (writing.to().length === 0) return no("There is nobody under To yet.");
  if (!writing.own().trim()) return no("There is nothing written yet.");
  asked = { mark: markOf(writing), until: Date.now() + 45_000 };
  return { text: `Send this to ${people(writing.to())}?`, tone: "ask" };
}
export const waitsForYes = () => asked !== null && asked.until > Date.now();
export const dropQuestion = () => { asked = null; };
/** The yes counts for exactly the text and the people that were asked about. */
export async function confirmSend(): Promise<Outcome & { sendId?: string }> {
  const writing = reach("writing");
  if (!writing || !asked || asked.until < Date.now()) return askToSend();
  if (asked.mark !== markOf(writing)) return askToSend();
  asked = null;
  working("Sending");
  const sendId = await writing.send();
  return sendId ? { text: "On its way. Say “undo that” to stop it.", sendId } : no("It was not sent. See the note on the screen.");
}

// ---- Reading aloud.

export async function textOf(threadId: string): Promise<string | null> {
  const found = await apiRequest<ThreadData>(`/api/mail/threads/${encodeURIComponent(threadId)}`, { method: "GET" });
  if (!found.ok) return null;
  const messages = found.data.thread.messages;
  const message = messages.findLast((entry) => !entry.isOutbound) ?? messages.at(-1);
  return message ? splitQuoted(message.bodyText).visible.trim() : null;
}

// ---- One command after the other.

async function carryOut(command: VoiceCommand, screen: VoiceScreen | null): Promise<Outcome> {
  const writing = reach("writing");
  switch (command.do) {
    case "cannot": return no(command.why);
    case "help": setting.showExamples(); return { text: "" };
    case "stop": return { text: "" };
    case "go": setting.push(command.href); return { text: "" };
    case "find": setting.push(command.from ? `/mail/search?${new URLSearchParams({ from: named(`Mail from ${command.from}`).slice(10) })}` : `/mail/search?${new URLSearchParams({ q: named(command.words ?? "") })}`); return { text: "" };
    case "handsFree": setting.push("/mail/focus?aloud=1"); return { text: "" };
    case "tell": return writeAnswer(command.text, command.who);
    case "rewrite": return rewrite(command.how);
    case "send": return waitsForYes() ? confirmSend() : askToSend();
    case "saveDraft": if (!writing) return no("Nothing is being written."); writing.save(); return { text: "" };
    case "discard": if (!writing) return { text: "" }; writing.discard(); return { text: "" };
    case "undo":
      if (writing?.stopSending) return (await writing.stopSending()) ? { text: "Stopped. It was not sent." } : no("It was too late to stop it.");
      if (writing && before?.writing === keyOf(writing)) { writing.setOwn(before.text); before = null; return { text: "The text is as it was." }; }
      break;
    case "readAloud": case "readAll": {
      const about = screen?.about();
      if (!about) return no(NOTHING);
      const text = await textOf(about.threadId);
      if (text === null) return no("That email could not be read just now.");
      void tell("Reading it. Press Escape to stop.", { aloud: false }).then(() => say(text, 4000));
      return { text: "", shown: true };
    }
    case "compose": if (!screen) { setting.push("/mail/compose"); return { text: "" }; } break;
    case "yes": case "no": return { text: "" };
  }
  if (!screen) return no("That works on the mail screens. Say “go to the inbox” first.");
  const done = command.do === "change" ? await screen.change?.(command.op, command.label) : command.do === "snooze" ? await screen.snooze?.(command.until) : await screen.run(command.do);
  if (done === null) return no(NOTHING);
  if (done === false || (done === undefined && ((command.do === "change" && !screen.change) || (command.do === "snooze" && !screen.snooze)))) return no("That cannot be done on this screen.");
  return { text: done ?? "", noted: command.do === "change" || command.do === "snooze" || undefined };
}

/** `waiting`: the assistant's suggestion that was on the screen before the person began to talk. Only that one can be accepted. */
export async function runSentence(text: string, waiting: string | null): Promise<Outcome> {
  const screen = reach("screen");
  const assistant = reach("assistant");
  const { timezone, labels } = voiceInfo();
  const place: VoicePlace = { now: new Date(), timezone, labels, screens: setting.screens, writing: reach("writing") !== null, round: screen?.round };
  const commands = voiceCommands(text, place) ?? voiceCommands(named(text), place);
  const first = commands?.[0]?.do;
  if (first === "yes" || first === "no") {
    if (waitsForYes()) {
      if (first === "yes") return confirmSend();
      dropQuestion();
      return { text: "Not sent." };
    }
    const card = assistant?.waiting() ?? null;
    if (!card) return no("There is nothing waiting for a yes.");
    if (first === "no") { assistant!.decline(); return { text: "Left as it is." }; }
    if (card.id !== waiting) return no("That suggestion is new. Look at it, then say it again.");
    if (!card.safe) return no("This one needs a press on its button.");
    assistant!.accept();
    return { text: card.title };
  }
  if (first !== "send") dropQuestion();
  if (!commands) {
    if (setting.assistant && text.trim().split(/\s+/).length > 1) { askAssistant(named(text)); return { text: "" }; }
    return no(`I heard “${text.trim()}”, and do not know what to do with it.`, true);
  }
  let last: Outcome = { text: "" };
  const said: string[] = [];
  let noted = true;
  for (const [at, command] of commands.entries()) {
    if (at > 0) await settled();
    last = await carryOut(command, reach("screen"));
    if (last.tone === "bad") break;
    if (last.shown) return last;
    if (last.text) { said.push(last.text); noted &&= last.noted === true; }
  }
  return last.tone ? last : { text: said.join(". "), noted: noted || undefined };
}
/** Shows what came of it. */
export function report(outcome: Outcome): void {
  if (outcome.shown) return;
  if (outcome.noted) { quiet(); if (outcome.text && voiceInfo().aloud) void say(outcome.text); return; }
  const ask = outcome.tone === "ask";
  void tell(outcome.text, {
    tone: outcome.tone, examples: outcome.examples,
    buttons: ask ? [{ label: "Send", main: true, press: () => void confirmSend().then(report) }, { label: "Not yet", press: () => { dropQuestion(); void tell(""); } }] : [],
  });
}
