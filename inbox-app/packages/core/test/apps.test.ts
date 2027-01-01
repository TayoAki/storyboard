import { describe, expect, it } from "vitest";
import { actionWords, appIsBlocked, argumentProblems, readsOnly, signInFor } from "../src";

describe("connecting an app", () => {
  it("takes the easiest way in that the service offers", () => {
    const way = (schemes: string[], managed: string[] = [], noAuth = false) => signInFor({ schemes, managed, noAuth }).way;
    expect(way([], [], true)).toBe("open");
    expect(way(["NO_AUTH"])).toBe("open");
    expect(way(["API_KEY", "OAUTH2"], ["OAUTH2"])).toBe("sign_in");
    expect(way(["DCR_OAUTH"])).toBe("sign_in");
    expect(way(["OAUTH2", "API_KEY"])).toBe("key");
    expect(way(["OAUTH2"])).toBe("setup");
    expect(way([])).toBe("setup");
  });
  it("never offers Composio's own tools, which reach every customer's connections", () => {
    for (const slug of ["composio", "composio_admin", "", "../x", "a b"]) expect(appIsBlocked(slug), slug).toBe(true);
    for (const slug of ["slack", "composio_search", "21st_mcp"]) expect(appIsBlocked(slug), slug).toBe(false);
  });
});

describe("what an action may do alone", () => {
  it("counts as reading only when it is marked so and its name agrees", () => {
    const reads = { readOnlyHint: true };
    expect(readsOnly(reads, "SLACK_LIST_CHANNELS")).toBe(true);
    expect(readsOnly(reads, "GMAIL_GET_ADDRESS")).toBe(true);
    for (const verb of ["SEND", "DELETE", "FORWARD", "PUBLISH", "SHARE", "EXECUTE", "MERGE", "UPSERT"]) expect(readsOnly(reads, `X_${verb}_THING`), verb).toBe(false);
    for (const marks of [null, {}, "readOnlyHint", { readOnlyHint: "true" }, { readOnlyHint: true, updateHint: true }, { readOnlyHint: true, destructiveHint: true }]) expect(readsOnly(marks, "X_LIST"), JSON.stringify(marks)).toBe(false);
  });
  it("is named in words", () => {
    expect(actionWords("slack", "SLACK_SEND_MESSAGE")).toBe("Send message");
  });
});

describe("the values the assistant fills in", () => {
  const schema = { type: "object", required: ["text"], properties: { text: { type: "string" }, count: { type: "integer" }, to: { type: ["array", "null"] }, free: {} } };
  it("are checked by name and kind", () => {
    expect(argumentProblems(schema, { text: "a", count: 2, to: null, free: { x: 1 } })).toEqual([]);
    expect(argumentProblems(schema, { count: 1.5, other: 1, toString: 1 })).toEqual(["“text” is missing.", "“count” must be integer.", "There is no value called “other”.", "There is no value called “toString”."]);
    expect(argumentProblems(schema, [])).toEqual(["The values must be an object."]);
    expect(argumentProblems(schema, { text: "x".repeat(2_000_000) })).toEqual(["The values are too long."]);
  });
});
