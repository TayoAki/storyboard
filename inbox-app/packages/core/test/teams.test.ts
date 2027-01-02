import { describe, expect, it } from "vitest";
import { saidToTeams, TEAMS_MARK, teamsCommand } from "../src";

const quiet = { every: false, active: false };
describe("what is said to the assistant in Teams", () => {
  it("starts with its name, or comes right after a word with it", () => {
    expect(saidToTeams("Inbox, what is new?", quiet)).toBe("what is new?");
    expect(saidToTeams("hey @inbox: yes", quiet)).toBe("yes");
    expect(saidToTeams("Inbox", quiet)).toBe("");
    expect(saidToTeams("Buy milk", quiet)).toBeNull();
    expect(saidToTeams("Inboxes are full", quiet)).toBeNull();
    expect(saidToTeams("And from Ana?", { every: false, active: true })).toBe("And from Ana?");
    expect(saidToTeams("Buy milk", { every: true, active: false })).toBe("Buy milk");
  });
  it("is never the app's own words", () => expect(saidToTeams(`${TEAMS_MARK} You have 3 new emails`, { every: true, active: true })).toBeNull());
});
describe("commands in Teams", () => {
  it("are only short, plain answers", () => {
    expect(teamsCommand("Yes!")).toEqual({ kind: "press", yes: true, card: null });
    expect(teamsCommand("no 2")).toEqual({ kind: "press", yes: false, card: 2 });
    expect(teamsCommand("yes, number 3")).toEqual({ kind: "press", yes: true, card: 3 });
    expect(teamsCommand("yes but not the one from Ana")).toEqual({ kind: "ask" });
    expect(teamsCommand("")).toEqual({ kind: "help" });
    expect(teamsCommand("new")).toEqual({ kind: "new" });
  });
});
