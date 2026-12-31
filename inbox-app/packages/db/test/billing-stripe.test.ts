import { describe, expect, it, vi } from "vitest";
import { billingSetup, SIGNATURE_TOLERANCE_SECONDS, stripeApiBase, testMode, verifyStripeSignature } from "../src/billing";
import { formFields, STRIPE_VERSION, stripeHttp } from "../src/billing/stripe-http";
import { billingEnv, clientOf, HOOK_SECRET, newFake, TEST_PLANS } from "./billing-world";
import { readForm } from "./fake-stripe";

describe("the signature of an event", () => {
  const rawBody = '{"id":"evt_1",  "spaces":"kept"}';
  const now = new Date("2026-05-20T10:00:00Z");
  const at = now.getTime() / 1000;
  const fake = newFake();
  const good = fake.sign(rawBody, HOOK_SECRET, at);
  const v1 = good.split("v1=")[1]!;
  const check = (header: string | null, over: Partial<Parameters<typeof verifyStripeSignature>[0]> = {}) => verifyStripeSignature({ rawBody, header, secret: HOOK_SECRET, now, ...over });

  it("is accepted for the exact bytes, among other entries, and while a secret is being replaced", () => {
    expect(check(good)).toBe(true);
    expect(check(`t=${at},v1=${"0".repeat(64)},v1=${v1},v0=whatever,payload=abc,secret=x`)).toBe(true);
  });
  it("is refused for anything else", () => {
    expect(check(good, { rawBody: JSON.stringify(JSON.parse(rawBody)) })).toBe(false);
    expect(check(good, { secret: "another" })).toBe(false);
    expect(check(good, { secret: "" })).toBe(false);
    for (const header of [null, "", "t=1", `v1=${v1}`, `t=${at}`, `t=${at},v0=${v1}`, `t=${at},v1=`, `t=${at},v1=${v1.slice(2)}`, `t=${at + 1},v1=${v1}`, `t=1,t=${at},v1=${v1}`, `t=abc,v1=${v1}`]) expect(check(header), String(header)).toBe(false);
  });
  it("may be up to five minutes off either way, so an old one cannot be played again later", () => {
    for (const off of [SIGNATURE_TOLERANCE_SECONDS, -SIGNATURE_TOLERANCE_SECONDS]) expect(check(fake.sign(rawBody, HOOK_SECRET, at + off))).toBe(true);
    for (const off of [SIGNATURE_TOLERANCE_SECONDS + 1, -SIGNATURE_TOLERANCE_SECONDS - 1]) expect(check(fake.sign(rawBody, HOOK_SECRET, at + off))).toBe(false);
  });
});

describe("whether plans are sold", () => {
  it("only with everything in place; anything missing means nobody is limited", () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(billingSetup({})).toEqual({ on: false, problem: null, plans: [] });
    expect(billingSetup({ SITE_PLANS_JSON: JSON.stringify(TEST_PLANS) })).toMatchObject({ on: false, problem: null });
    expect(billingSetup(billingEnv()).on).toBe(true);
    for (const key of Object.keys(billingEnv())) expect(billingSetup({ ...billingEnv(), [key]: "" }), key).toMatchObject({ on: false, problem: expect.stringContaining(key) });
    expect(billingSetup(billingEnv([TEST_PLANS[1]]))).toMatchObject({ on: false, problem: expect.stringContaining("default") });
    // The log names what is missing and never a value.
    expect(error.mock.calls.flat().join(" ")).not.toContain(HOOK_SECRET);
    error.mockRestore();
  });
  it("knows a test key by its beginning", () => {
    const setup = (kind: string) => billingSetup({ ...billingEnv(), STRIPE_SECRET_KEY: ["sk", kind, "x"].join("_") });
    expect([testMode(setup("test")), testMode(setup("live"))]).toEqual([true, false]);
  });
  it("talks to a stand-in only outside production and only on this computer", () => {
    const local = "http://localhost:3795";
    expect(stripeApiBase({ STRIPE_API_BASE: local })).toBe(local);
    for (const env of [{}, { STRIPE_API_BASE: local, NODE_ENV: "production" }, { STRIPE_API_BASE: "https://elsewhere.example" }, { STRIPE_API_BASE: "http://localhost:1@elsewhere.example" }]) expect(stripeApiBase(env)).toBe("https://api.stripe.com");
  });
});

describe("the requests to Stripe", () => {
  it("write nested fields the way Stripe reads them", () => {
    const fields = { a: 1, no: null, items: [{ id: "x", price: "p" }], b: { c: { d: true } } };
    expect(decodeURIComponent(formFields(fields).toString())).toBe("a=1&items[0][id]=x&items[0][price]=p&b[c][d]=true");
    expect(readForm(formFields(fields).toString())).toMatchObject({ items: { 0: { id: "x" } }, b: { c: { d: "true" } } });
  });
  it("carry the pinned version, and never an address made from something that is not an id", async () => {
    const fake = newFake();
    await clientOf(fake).price("price_small");
    expect(fake.requests[0]).toMatchObject({ version: STRIPE_VERSION });
    await expect(clientOf(fake).invoice("cus_1", "../customers/cus_2")).resolves.toBeNull();
    expect(fake.requests).toHaveLength(1);
  });
  it("tell apart what may work later and what will not", async () => {
    const answering = (status: number, body: unknown = { error: { code: "c", message: "m" } }) => stripeHttp({ secretKey: "x", base: "https://stripe.example", fetcher: async () => Response.json(body, { status }) }).price("price_1");
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    for (const status of [500, 503, 429, 409, 401, 403]) await expect(answering(status), String(status)).rejects.toMatchObject({ kind: "unavailable" });
    for (const status of [400, 402, 404]) await expect(answering(status), String(status)).rejects.toMatchObject({ kind: "refused" });
    error.mockRestore();
    await expect(stripeHttp({ secretKey: "x", base: "https://stripe.example", fetcher: async () => { throw new TypeError("no"); } }).price("price_1")).rejects.toMatchObject({ kind: "unavailable" });
  });
});
