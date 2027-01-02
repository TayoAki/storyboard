import { describe, expect, it } from "vitest";
import { isHintEcho, isNoise, joinedAt, keepsWhatWasSaid, lightlyTidied, namesHint, spokenTime, VOICE_EXAMPLES, voiceCommands, withKnownNames, type VoicePlace } from "../src";

// A Wednesday, 10:00 in Amsterdam.
const now = new Date("2026-11-18T09:00:00Z");
const timezone = "Europe/Amsterdam";
const place: VoicePlace = { now, timezone, labels: ["Receipts", "Bed and Breakfast", "Customers"], screens: [{ label: "Rules", href: "/rules" }, { label: "Clean up", href: "/cleanup" }, { label: "Calendar", href: "/calendar" }] };
const ask = (text: string, more: Partial<VoicePlace> = {}) => voiceCommands(text, { ...place, ...more });
const short = (text: string, more: Partial<VoicePlace> = {}) => ask(text, more)?.map((command) => (command.do === "change" ? [command.op, command.label].filter(Boolean).join(":") : command.do)).join(" ") ?? null;

describe("spoken commands", () => {
  it.each([
    ["Archive this.", "archive"], ["Can you please archive this email?", "archive"], ["okay, archive it now", "archive"], ["Um, archive that one, thanks", "archive"], ["Put it away", "archive"],
    ["Move this back to my inbox", "unarchive"], ["Star this", "star"], ["Remove the star", "unstar"], ["Mark as read", "mark_read"], ["Mark this as unread", "mark_unread"],
    ["Next", "next"], ["next email", "next"], ["Go back", "back"], ["Undo that.", "undo"], ["Undo everything", "undoAll"], ["Reply", "reply"], ["Reply to all", "replyAll"], ["Forward this", "forward"],
    ["New email", "compose"], ["Block this sender", "block"], ["Label this", "labels"], ["Label it receipts", "add_label:Receipts"], ["Label this as Customer", "add_label:Customers"], ["File this under bed and breakfast", "add_label:Bed and Breakfast"], ["Remove the label receipts", "remove_label:Receipts"],
    ["Read it to me", "readAloud"], ["Read my inbox", "handsFree"], ["Go through my mail with me", "handsFree"], ["What can I say?", "help"], ["Send it.", "send"], ["Yes, send it", "send"], ["Do it", "yes"], ["No thanks", "no"],
    ["Archive this and open the next one.", "archive open"], ["Open the next one", "next open"], ["Star this and open the next one", "star next open"], ["Label it receipts and archive it", "add_label:Receipts archive"], ["Star this, label it customers, and archive it", "star add_label:Customers archive"],
    ["Archive this and next", "archive next"], ["Go to the rules", "go"], ["Open my calendar", "go"], ["Show me receipts", "go"], ["Go to drafts", "go"],
  ])("%s", (text, expected) => expect(short(text)).toBe(expected));

  it.each([
    "", "I should archive this some day", "Don't archive this", "Archive all newsletters older than a month", "Archive this and call my mother", "What did Ines say about the quote?", "The archive is full",
    "Show me everything from Ines Marlowe that I haven't answered", "Tell me about this email", "Remind me to buy milk", "I'll send it tomorrow", "Why was this archived?", "Star Wars tickets", "Please stop sending me this", "Never archive this", "Undo the knot",
    "Archive this and send it", "Archive this and tell her thanks",
  ])("does nothing for “%s”", (text) => expect(ask(text)).toBeNull());

  it("never lets one sentence write and send", () => {
    expect(ask("Tell her Friday works and send it")).toEqual([{ do: "tell", text: "Tell her Friday works", who: null }]);
    expect(ask("Reply that I agree, and then send it now")).toEqual([{ do: "tell", text: "I agree", who: null }]);
  });
  it("keeps an answer whole, with the name that was said", () => {
    expect(ask("Tell Siobhan Thursday works and ask for the invoice")).toEqual([{ do: "tell", text: "Tell Siobhan Thursday works and ask for the invoice", who: "Siobhan" }]);
    expect(ask("Let them know that we are closed")).toMatchObject([{ do: "tell", who: null }]);
  });
  it("searches by words or by sender", () => {
    expect(ask("Show me emails from Ana Silva")).toEqual([{ do: "find", from: "Ana Silva" }]);
    expect(ask("Search for the Tidewater invoice")).toEqual([{ do: "find", words: "the Tidewater invoice" }]);
  });
  it("deletes what is open, but while writing it is about the text", () => {
    for (const text of ["Delete this", "Trash it", "Throw it in the bin", "Move this to the trash"]) expect(ask(text)).toEqual([{ do: "change", op: "trash" }]);
    expect(ask("Take it out of the trash")).toEqual([{ do: "change", op: "untrash" }]);
    expect(voiceCommands("Delete this", { now: new Date(), timezone: "UTC", writing: true })).toEqual([{ do: "discard" }]);
    for (const text of ["Delete all my newsletters", "Delete the rule about invoices"]) expect(ask(text)).toBeNull();
  });
  it("says why when it is understood but cannot be done", () => {
    for (const text of ["Label this as Nonsense", "Snooze it until the cows come home"]) expect(ask(text)).toMatchObject([{ do: "cannot" }]);
  });
  it("snoozes until a time, or asks for one", () => {
    expect(ask("Snooze it until Monday at nine.")).toEqual([{ do: "snooze", until: "2026-11-23T08:00:00.000Z" }]);
    expect(ask("Snooze this until tomorrow at 9:30")).toEqual([{ do: "snooze", until: "2026-11-19T08:30:00.000Z" }]);
    expect(ask("Remind me about this in two hours and open the next one")).toMatchObject([{ do: "snooze" }, { do: "open" }]);
    expect(ask("Snooze")).toEqual([{ do: "snooze", until: null }]);
  });
  it("takes one word for an answer only while going through mail", () => {
    for (const word of ["Later", "Skip", "Done"]) expect(ask(word)).toBeNull();
    expect(["Later", "Skip", "Done", "Next", "Archive", "Tomorrow"].map((word) => short(word, { round: true }))).toEqual(["snooze", "keep", "archive", "keep", "archive", "snooze"]);
  });
  it("changes a text only while one is being written", () => {
    expect(ask("Make it shorter")).toBeNull();
    expect(ask("Make it shorter", { writing: true })).toEqual([{ do: "rewrite", how: "Make it shorter" }]);
    expect(ask("Add that parking is free", { writing: true })).toEqual([{ do: "rewrite", how: "Add that parking is free" }]);
  });
  it("understands every example it shows", () => {
    for (const group of VOICE_EXAMPLES) for (const example of group.say) {
      const found = ask(example, { writing: group.where === "writing", round: group.where === "round" });
      expect(found, example).not.toBeNull();
      expect(found!.some((command) => command.do === "cannot"), example).toBe(false);
    }
  });
});

describe("spoken times", () => {
  const at = (text: string, from = now) => spokenTime(text, from, timezone)?.toLocaleString("sv-SE", { timeZone: timezone }).slice(0, 16) ?? null;
  it.each([
    ["Monday at nine", "2026-11-23 09:00"], ["Monday", "2026-11-23 08:00"], ["next Wednesday", "2026-11-25 08:00"], ["Friday next week", "2026-11-27 08:00"], ["Monday next week", "2026-11-23 08:00"],
    ["tomorrow", "2026-11-19 08:00"], ["tomorrow morning", "2026-11-19 08:00"], ["tomorrow evening at seven", "2026-11-19 19:00"], ["tomorrow at 9:30", "2026-11-19 09:30"], ["tomorrow at 3", "2026-11-19 15:00"], ["the day after tomorrow at noon", "2026-11-20 12:00"],
    ["tonight", "2026-11-18 20:00"], ["tonight at nine", "2026-11-18 21:00"], ["this afternoon", "2026-11-18 14:00"], ["at nine", "2026-11-19 09:00"], ["at half past four", "2026-11-18 16:30"], ["quarter to five", "2026-11-18 16:45"], ["5 p.m.", "2026-11-18 17:00"], ["11 am", "2026-11-18 11:00"],
    ["in two hours", "2026-11-18 12:00"], ["in half an hour", "2026-11-18 10:30"], ["for a week", "2026-11-25 08:00"], ["in three days at ten", "2026-11-21 10:00"], ["in twenty five minutes", "2026-11-18 10:25"],
    ["later", "2026-11-18 13:00"], ["the weekend", "2026-11-21 09:00"], ["next week", "2026-11-23 08:00"], ["December 3rd", "2026-12-03 08:00"], ["the 3rd of January at two", "2027-01-03 14:00"],
  ])("%s", (text, expected) => expect(at(text)).toBe(expected));
  it.each(["the cows come home", "Monday or Tuesday", "February 31", "today at nine", "at 27", "", "Monday at nine or so"])("does not guess “%s”", (text) => expect(at(text)).toBeNull());
});

describe("names and noise", () => {
  const names = ["Dana Whitfield", "Northpeak", "Siobhan", "Ana", "Tidewater Joinery"];
  it("writes names the way the person does, and leaves ordinary words alone", () => {
    expect(withKnownNames("tell dana whitefield at north peak that siobahn agrees.", names)).toBe("tell Dana Whitfield at Northpeak that Siobhan agrees.");
    expect(withKnownNames("an analysis of the anagram, and a banana", names)).toBe("an analysis of the anagram, and a banana");
    expect(withKnownNames("Ask Siobahn whether I walked. Walked, I said, past Dana Whitefield's.", [], ["Siobhan Murphy", "Ana Walker", "Dana Whitfield"])).toBe("Ask Siobhan whether I walked. Walked, I said, past Dana Whitfield's.");
    expect(withKnownNames("tidewater joinery's invoice", names)).toBe("Tidewater Joinery's invoice");
  });
  it("keeps the hint within its size", () => {
    expect(namesHint(names, 40)).toBe("Names: Dana Whitfield, Northpeak");
    expect(namesHint([])).toBe("");
  });
  it("hears nothing when a service gives back the hint or an invented line", () => {
    expect(isHintEcho("Dana Whitfield, Northpeak, Siobhan", names)).toBe(true);
    expect(isHintEcho("Names: Dana Whitfield, Northpeak", names)).toBe(true);
    expect(isHintEcho("Siobhan", names)).toBe(false);
    expect(isHintEcho("Ask Siobhan", names)).toBe(false);
    expect(["Thank you for watching!", "[BLANK_AUDIO]", "...", "you"].every(isNoise)).toBe(true);
    expect(isNoise("Thank you")).toBe(false);
  });
  it("tidies without changing what was said, and notices when a model did", () => {
    expect(lightlyTidied("um, hello, uh, there")).toBe("Hello, there");
    expect(keepsWhatWasSaid("um thursday works no wait friday", "Friday works.")).toBe(true);
    expect(keepsWhatWasSaid("what is the capital of france", "The capital of France is Paris, a city on the Seine.")).toBe(false);
    expect(keepsWhatWasSaid("can you come at nine", "Can you come at 9?")).toBe(true);
  });
  it("puts a space only where one is missing", () => {
    expect([joinedAt("", "a"), joinedAt("Hi", "there"), joinedAt("Hi ", "there"), joinedAt("Hi", ", you")]).toEqual(["a", " there", "there", ", you"]);
  });
});
