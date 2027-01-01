import { describe, expect, it } from "vitest";
import { checkConfig, cleanReason, decideFlag, FLAGS, isAdminPath, isFlagKey, isOperator, operatorEmails, rolloutPosition, launchSteps, settingsPresent } from "../src";

const env = (extra: Record<string, string | undefined> = {}) => ({ NODE_ENV: "production", ADMIN_EMAILS: "Boss@Service.test, second@service.test", ...extra });
const google = { method: "google", email: "boss@service.test", verifiedEmail: "boss@service.test" };

describe("who is an operator", () => {
  it("reads whole addresses from the list; empty, blank and wildcards name nobody", () => {
    expect(operatorEmails(env())).toEqual(["boss@service.test", "second@service.test"]);
    expect(operatorEmails(env({ ADMIN_EMAILS: "a@b.test;c@d.test\n e@f.test" }))).toHaveLength(3);
    for (const list of [undefined, "", "  ,, ", "*", "@service.test", "*@service.test", "service.test", "a@b"]) expect(operatorEmails(env({ ADMIN_EMAILS: list })), String(list)).toEqual([]);
    for (const list of [undefined, "", "*", "@service.test"]) expect(isOperator(google, env({ ADMIN_EMAILS: list }))).toBe(false);
  });
  it("needs an address the sign-in provider verified, equal to the one listed", () => {
    expect(isOperator(google, env())).toBe(true);
    expect(isOperator({ ...google, email: " BOSS@service.test" }, env())).toBe(true);
    for (const wrong of [{ ...google, verifiedEmail: null }, { ...google, verifiedEmail: "other@service.test" }, { ...google, email: "other@service.test" }, { ...google, email: "boss@service.test.evil.test" }, null, undefined]) expect(isOperator(wrong, env())).toBe(false);
  });
  it("never counts the development sign-in in production, nor a way of signing in it does not know", () => {
    const dev = { method: "dev", email: "boss@service.test", verifiedEmail: null };
    expect(isOperator(dev, env({ NODE_ENV: "development" }))).toBe(true);
    for (const extra of [{}, { ALLOW_DEV_LOGIN: "1" }, { NODE_ENV: undefined }, { NODE_ENV: "staging" }]) expect(isOperator(dev, env(extra)), JSON.stringify(extra)).toBe(false);
    expect(isOperator({ ...dev, verifiedEmail: "boss@service.test" }, env())).toBe(false);
    for (const method of ["", "api-key", "password", "Google"]) expect(isOperator({ ...google, method }, env({ NODE_ENV: "development" })), method).toBe(false);
  });
  it("knows every spelling of its addresses, and only those", () => {
    for (const path of ["/admin", "/admin/", "/admin/queue", "//admin", "/%61dmin", "/%2561dmin/log", "/ADMIN", "/./admin", "/api/admin", "/api/admin/views", "/api//admin/x", "/%61pi/%61dmin", "/api%2Fadmin"]) expect(isAdminPath(path), path).toBe(true);
    for (const path of ["/", "/administrator", "/team/admin", "/api/team/admin", "/api/v1/admin", "/api", "/%E0%A4%A"]) expect(isAdminPath(path), path).toBe(false);
  });
  it("takes a reason that says something", () => {
    expect(cleanReason("  ticket 42\n asked  ")).toBe("ticket 42  asked");
    for (const reason of [undefined, null, 5, "", "    ", "abc", "x".repeat(501)]) expect(cleanReason(reason)).toBeNull();
  });
});

describe("flags", () => {
  const ids = Array.from({ length: 4000 }, (_, index) => `acct_${index}`);
  it("keeps a mailbox's place, and a higher share only adds mailboxes", () => {
    expect(rolloutPosition("some-flag", "acct_1")).toBe(rolloutPosition("some-flag", "acct_1"));
    let before = new Set<string>();
    for (const rollout of [0, 1, 10, 35, 80, 100]) {
      const now = new Set(ids.filter((id) => decideFlag("some-flag", id, { enabled: true, rollout })));
      expect([...before].every((id) => now.has(id))).toBe(true);
      expect(Math.abs(now.size / ids.length - rollout / 100)).toBeLessThan(0.03);
      before = now;
    }
    expect(before.size).toBe(ids.length);
  });
  it("does not pick the same mailboxes for two flags", () => {
    const ten = (key: string) => ids.filter((id) => decideFlag(key, id, { enabled: true, rollout: 10 }));
    const second = new Set(ten("flag-b"));
    expect(ten("flag-a").filter((id) => second.has(id)).length).toBeLessThan(ids.length * 0.03);
  });
  it("off beats a chosen mailbox, a chosen mailbox beats the share", () => {
    expect(decideFlag("f", "a", { enabled: false, rollout: 100, target: true })).toBe(false);
    expect(decideFlag("f", "a", { enabled: true, rollout: 0, target: true })).toBe(true);
    expect(decideFlag("f", "a", { enabled: true, rollout: 100, target: false })).toBe(false);
  });
  it("only knows its own keys", () => {
    for (const key of Object.keys(FLAGS)) expect(key).toMatch(/^[a-z0-9-]+$/);
    for (const key of ["", "toString", "__proto__", "constructor"]) expect(isFlagKey(key)).toBe(false);
  });
});

describe("the settings check", () => {
  const names = checkConfig({}).map((finding) => finding.name);
  it("never repeats a value, whatever it is set to", () => {
    for (const production of ["production", "development"]) {
      const marked = Object.fromEntries([...names, "MAIL_PROVIDER"].map((name) => [name, `MARKED-${name}-value`]));
      const text = JSON.stringify([checkConfig({ ...marked, NODE_ENV: production }), settingsPresent(marked)]);
      expect(text).not.toContain("MARKED");
    }
  });
  it("says what is missing, wrong and risky", () => {
    const state = (env: Record<string, string>) => Object.fromEntries(checkConfig(env).map((finding) => [finding.name, finding.state]));
    expect(state({})).toMatchObject({ DATABASE_URL: "missing", LLM_API_KEY: "missing", GOOGLE_CLIENT_ID: "off", COMPOSIO_API_KEY: "off", APP_URL: "off" });
    expect(state({ NODE_ENV: "production", APP_URL: "http://plain.test", GOOGLE_CLIENT_ID: "x", AUTH_SECRET: "short", ALLOW_DEV_LOGIN: "1", MAIL_PROVIDER: "composio", SITE_PLANS_JSON: "{", CONFIDENCE_THRESHOLD: "7", APP_ENCRYPTION_KEY: "abc" }))
      .toMatchObject({ APP_URL: "wrong", GOOGLE_CLIENT_SECRET: "missing", AUTH_SECRET: "wrong", ALLOW_DEV_LOGIN: "risky", COMPOSIO_API_KEY: "missing", SITE_PLANS_JSON: "wrong", CONFIDENCE_THRESHOLD: "wrong", APP_ENCRYPTION_KEY: "wrong" });
    expect(state({ NODE_ENV: "production", DATABASE_URL: "postgres://x@y/z", APP_URL: "https://ok.test", LLM_API_KEY: "k", APP_ENCRYPTION_KEY: "ab".repeat(32) })).toMatchObject({ DATABASE_URL: "good", APP_URL: "good", LLM_API_KEY: "good", APP_ENCRYPTION_KEY: "good", ALLOW_DEV_LOGIN: "off" });
  });
});

describe("what stands between the service and the public", () => {
  const ready = {
    LLM_API_KEY: "k", GOOGLE_CLIENT_ID: "i", GOOGLE_CLIENT_SECRET: "s", AUTH_SECRET: "a", COMPOSIO_API_KEY: "c", APP_ENCRYPTION_KEY: "e", SITE_CONTACT_EMAIL: "help@ours.test", APP_URL: "https://mail.ours.test",
    STRIPE_SECRET_KEY: "sk_live_1", STRIPE_WEBHOOK_SECRET: "whsec_1", SITE_PLANS_JSON: JSON.stringify([{ name: "Free", price: "$0", default: true }, { name: "Plus", price: "$35", stripePrice: "price_1QabcDEF2345678" }]),
  };
  const facts = { testMailboxes: 0, workerRunning: true, notices: true };
  const todo = (env: Record<string, string>, with_ = facts) => launchSteps(env, with_).filter((step) => step.state === "todo").map((step) => step.id);
  it("has nothing left when everything is set, and names each thing that is not", () => {
    expect(todo(ready)).toEqual([]);
    expect(todo({})).toEqual(["ai", "sign-in", "mail", "keys", "billing", "address", "contact"]);
    for (const [extra, id] of [[{ ALLOW_DEV_LOGIN: "1" }, "test-sign-in"], [{ ALLOW_SANDBOX_MAILBOX: "1" }, "test-mailboxes"], [{ PREVIEW_PASSWORD: "x" }, "open"], [{ LOAD_SAMPLE_DATA: "1" }, "sample"], [{ APP_URL: "https://x.up.railway.app" }, "address"], [{ APP_URL: "http://mail.ours.test" }, "address"], [{ STRIPE_SECRET_KEY: "sk_test_1" }, "billing"], [{ SITE_PLANS_JSON: ready.SITE_PLANS_JSON.replace("1QabcDEF2345678", "plus") }, "billing"], [{ SITE_PLANS_JSON: "{" }, "billing"]] as const) expect(todo({ ...ready, ...extra }), JSON.stringify(extra)).toEqual([id]);
    expect(todo(ready, { testMailboxes: 2, workerRunning: false, notices: false })).toEqual(["mail", "worker", "sample"]);
  });
  it("never repeats a setting's value", () => {
    const marked = Object.fromEntries(Object.keys(ready).concat("PREVIEW_PASSWORD").map((name) => [name, `MARKED-${name}`]));
    expect(JSON.stringify(launchSteps(marked, facts))).not.toContain("MARKED");
  });
});
