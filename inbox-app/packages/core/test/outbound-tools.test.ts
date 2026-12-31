import { argumentHeaders, buildArguments, checkAiValue, checkOutboundUrl, extraPorts, headerValue, mirroredHeaders, cleanText, toolStepProblems, toolFields, valueFromEmail, visibleJson } from "../src";
import { describe, expect, it } from "vitest";

describe("addresses a user may type", () => {
  it("accepts an ordinary https address and gives it one spelling", () => {
    expect(checkOutboundUrl(" https://Tools.Example.COM/mcp ")).toEqual({ ok: true, url: "https://tools.example.com/mcp", host: "tools.example.com", port: 443 });
    expect(checkOutboundUrl("https://tools.example.com:443/a?team=4")).toMatchObject({ ok: true, url: "https://tools.example.com/a?team=4" });
    expect(checkOutboundUrl("https://tools.example.com:8443/", { ports: [8443] })).toMatchObject({ ok: true, port: 8443 });
  });
  const hostile = [
    "", "tools.example.com", "http://tools.example.com/", "ftp://tools.example.com/", "file:///etc/passwd", "gopher://tools.example.com/", "https:tools.example.com", "https:///tools.example.com", "//tools.example.com",
    "https://localhost/", "https://LOCALHOST/", "https://foo.localhost/", "https://printer.local/", "https://metadata.google.internal/", "https://db.internal/", "https://router.lan/", "https://nas.home.arpa/", "https://1.0.0.127.in-addr.arpa/",
    "https://127.0.0.1/", "https://127.1/", "https://2130706433/", "https://0x7f.1/", "https://0177.0.0.1/", "https://0x7f000001/", "https://10.0.0.1/", "https://169.254.169.254/latest/meta-data", "https://8.8.8.8/", "https://1.2.3.4./",
    "https://[::1]/", "https://[::ffff:127.0.0.1]/", "https://[fd00:ec2::254]/", "https://[2606:4700::1111]/", "https://①②⑦.⓪.⓪.①/", "https://127。0。0。1/",
    "https://user@tools.example.com/", "https://user:pw@tools.example.com/", "https://:@tools.example.com/", "https://@tools.example.com/", "https://tools.example.com@127.0.0.1/", "https://127.0.0.1#@tools.example.com/", "https://tools.example.com\\@127.0.0.1/", "https:\\\\127.0.0.1/",
    "https://tools.example.com:22/", "https://tools.example.com:8443/", "https://tools.example.com:0/", "https://tools.example.com:99999/", "https://tools.example.com./", "https://tools..example.com/", "https://-tools.example.com/", "https://single/",
    "https://tools.exam\tple.com/", "https://tools.example.com/a\r\nX-Evil: 1", "https://tools.example.com/ a", "https://tools.example.com/#x", "https://exаmple.com/", "https://tools.example.com/?api_key=abc", "https://tools.example.com/?access_token=abc", "https://tools.example.com/?KEY=a", `https://tools.example.com/${"a".repeat(1000)}`,
  ];
  it.each(hostile)("refuses %j", (value) => expect(checkOutboundUrl(value).ok).toBe(false));
  it("refuses the app's own address and reads the operator's ports strictly", () => {
    expect(checkOutboundUrl("https://mail.example.com/api/mcp", { ownHost: "Mail.example.com" }).ok).toBe(false);
    expect(extraPorts("8443, 9443 70000 -1 x 22a 0")).toEqual([8443, 9443]);
    expect(extraPorts(undefined)).toEqual([]);
  });
});

describe("text from a tool server", () => {
  it("loses what cannot be seen, keeps the rest, and is cut", () => {
    expect(cleanText("a\u202eb\u200bc\u0007d\r\ne\tf", 50)).toBe("abcd\ne\tf");
    expect(cleanText("x".repeat(20), 5)).toBe("xxxx…");
    expect(cleanText({ evil: true }, 5)).toBe("");
  });
  it("shows hidden characters in what would be sent, without changing it", () => {
    const json = JSON.stringify({ to: "bob\u202e", tag: "\u{e0041}x" });
    expect(visibleJson(json)).toContain("bob\\u202e");
    expect(JSON.parse(visibleJson(json))).toEqual(JSON.parse(json));
  });
});

const SCHEMA = {
  type: "object", required: ["title", "n"],
  properties: { title: { type: "string", maxLength: 10 }, n: { type: "integer" }, amount: { type: ["number", "null"] }, on: { type: "boolean" }, kind: { type: "string", enum: ["bug", "idea"] }, more: { type: "array" } },
};

describe("arguments", () => {
  it("reads the fields and refuses names that could do harm", () => {
    expect(toolFields(SCHEMA).fields.map((field) => [field.name, field.type, field.required])).toEqual([["title", "text", true], ["n", "integer", true], ["amount", "number", false], ["on", "yesno", false], ["kind", "text", false], ["more", "json", false]]);
    const odd = toolFields(JSON.parse('{"properties":{"__proto__":{"type":"string"},"constructor":{"type":"string"},"a\\u202e":{"type":"string"},"ok":{"type":"string"}}}'));
    expect(odd.fields.map((field) => field.name)).toEqual(["ok"]);
    expect(odd.skipped).toHaveLength(3);
    for (const schema of [null, 4, "x", [], {}, { properties: [] }]) expect(toolFields(schema).fields).toEqual([]);
  });
  it("builds typed values and lists every problem", () => {
    expect(buildArguments(SCHEMA, { title: "Hello", n: "4", on: "true", kind: "bug", more: "[1]" })).toEqual({ ok: true, text: '{"title":"Hello","n":4,"on":true,"kind":"bug","more":[1]}' });
    const refused = buildArguments(SCHEMA, { title: "much too long a title", n: "4.5", amount: "0x10", on: "maybe", kind: "other", more: "{", extra: "1" });
    expect(refused.ok ? [] : refused.problems).toHaveLength(7);
    expect(buildArguments(SCHEMA, {})).toMatchObject({ ok: false, problems: ["“title” is needed.", "“n” is needed."] });
  });
  it("repeats marked fields as headers, encoded, and drops a tool that marks them wrongly", () => {
    const schema = { type: "object", properties: { region: { type: "string", "x-mcp-header": "Region" }, deep: { type: "object", properties: { n: { type: "integer", "x-mcp-header": "N" } } }, gone: { type: "string", "x-mcp-header": "Gone" } } };
    expect(argumentHeaders(schema, { region: "line1\nline2", deep: { n: 42 }, gone: null })).toEqual({ "mcp-param-region": "=?base64?bGluZTEKbGluZTI=?=", "mcp-param-n": "42" });
    expect(headerValue("us-west1")).toBe("us-west1");
    expect(headerValue(" padded ")).toBe("=?base64?IHBhZGRlZCA=?=");
    expect(headerValue("=?base64?literal?=")).toBe("=?base64?PT9iYXNlNjQ/bGl0ZXJhbD89?=");
    const bad = (property: object) => mirroredHeaders({ type: "object", properties: { a: property } });
    expect(bad({ type: "string", "x-mcp-header": "X\r\nEvil: 1" })).toBeNull();
    expect(bad({ type: "string", "x-mcp-header": "" })).toBeNull();
    expect(bad({ type: "number", "x-mcp-header": "A" })).toBeNull();
    expect(bad({ type: "array", items: { type: "string", "x-mcp-header": "A" } })).toBeNull();
    expect(mirroredHeaders({ type: "object", properties: { a: { type: "string", "x-mcp-header": "A" }, b: { type: "string", "x-mcp-header": "a" } } })).toBeNull();
  });
});

describe("saved steps", () => {
  it("lets text come from the email, and nothing else", () => {
    expect(toolStepProblems(SCHEMA, { title: { source: "subject" }, n: { source: "fixed", text: "3" } })).toEqual({});
    expect(Object.keys(toolStepProblems(SCHEMA, { title: { source: "ai", text: " " }, n: { source: "sender" }, on: { source: "ai", text: "x" }, kind: { source: "subject" }, zzz: { source: "fixed", text: "1" } })).sort()).toEqual(["kind", "n", "on", "title", "zzz"]);
  });
  it("cleans and cuts what an email brings", () => {
    const message = { from: { email: "eve@evil.test", name: "Eve\u202e\nBcc: x" }, subject: "S".repeat(500), receivedAt: new Date(0) };
    expect(valueFromEmail("sender_name", message)).toBe("Eve Bcc: x");
    expect(valueFromEmail("subject", message)).toHaveLength(200);
    expect(valueFromEmail("ai", message)).toBeNull();
  });
  it("holds the AI to a short text without links or addresses, or to the listed values", () => {
    const [title, , , , kind] = toolFields(SCHEMA).fields;
    expect(checkAiValue(title!, "Call back")).toEqual({ ok: true, text: "Call back" });
    for (const raw of ["see https://evil.test/x", "mail eve@evil.test", "x".repeat(201), null, { a: 1 }]) expect(checkAiValue(title!, raw).ok).toBe(false);
    expect(checkAiValue(kind!, "BUG")).toEqual({ ok: true, text: "bug" });
    expect(checkAiValue(kind!, "delete everything").ok).toBe(false);
  });
});
