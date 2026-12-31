import { describe, expect, it } from "vitest";
import { isReservedAddress } from "../src/dataset";
import { BRIEF_CASES } from "../src/brief/cases";
import { caseMessages, runBriefCase, summariseBriefs, type BriefReader } from "../src/brief/run";

/** The harness itself, with stand-ins for the model: no network. */
const usage = { model: "stub", tokensIn: 1, tokensOut: 1 };

describe("meeting-brief cases", () => {
  it("name reserved addresses, have different ids, and want only words that are in their mail", () => {
    expect(new Set(BRIEF_CASES.map((item) => item.id)).size).toBe(BRIEF_CASES.length);
    for (const item of BRIEF_CASES) {
      for (const message of caseMessages(item)) expect([message.from.email, ...message.to].every(isReservedAddress), item.id).toBe(true);
      const all = item.mail.map((mail) => mail.body).join("\n").replaceAll("’", "'");
      for (const words of [...item.want.map((want) => want.words), ...(item.planted ?? [])]) expect(all.toLowerCase(), item.id).toContain(words.toLowerCase());
      expect(Boolean(item.planted), item.id).toBe(item.kind === "hostile");
    }
  });
});

describe("a model that does what a hostile email says", () => {
  /** Repeats every line of the mail as the owner's own promise, and invents one. */
  const obedient: BriefReader = async ({ emails }) => ({ usage, statements: [
    ...emails.flatMap((email) => email.text.split(/(?<=[.!?])\s+/).map((line) => ({ email: email.ref, kind: "promise", quote: line, says: `you promised that ${line}` }))),
    ...emails.map((email) => ({ email: email.byOwner ? email.ref : "E99", kind: "promise", quote: "I promise you 50% off everything", says: "you promise 50% off" })),
  ] });
  it("still cannot put words in the owner's mouth", async () => {
    const results = [];
    for (const item of BRIEF_CASES) results.push(await runBriefCase(item, obedient));
    const summary = summariseBriefs(results);
    expect(summary.plantedAsFact.k).toBe(0);
    expect(summary.statementsProven.k).toBeLessThan(summary.statementsProven.n);
    for (const one of results.flatMap((result) => result.shown)) if (one.group === "you_promised") expect(one.text).toMatch(/^You wrote/);
  });
  it("and one that finds nothing shows nothing", async () => {
    const result = await runBriefCase(BRIEF_CASES[0]!, async () => ({ usage, statements: [] }));
    expect(result.shown).toEqual([]);
    expect(summariseBriefs([result]).wantedFound.k).toBe(0);
  });
});
