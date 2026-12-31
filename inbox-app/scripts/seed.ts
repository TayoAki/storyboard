import { createDb, migrate, upsertRule } from "@app/db";

/** Create one development user with a sandbox mailbox and three starter rules. Safe to re-run. */
const db = createDb();
await migrate(db);

const email = process.env.SEED_EMAIL ?? "you@yourcompany.test";
await db.query("insert into users (id, email, name) values ('user_dev', $1, 'Dev user') on conflict (id) do nothing", [email]);
await db.query("insert into mail_accounts (id, user_id, provider, email) values ('acct_dev', 'user_dev', 'sandbox', $1) on conflict (id) do nothing", [email]);

const base = { enabled: true, instructions: null, conditions: {}, matchMode: "all" as const, leadSource: null };

await upsertRule(db, "acct_dev", {
  ...base, id: "rule_receipts", name: "Receipts", kind: "standard", trustLevel: "auto_reversible", position: 0,
  conditions: { subject: "receipt, invoice, order confirmation" },
  actions: [{ type: "label", params: { label: "Receipts" } }, { type: "archive" }],
});

await upsertRule(db, "acct_dev", {
  ...base, id: "rule_leads", name: "Website leads", kind: "lead_source", trustLevel: "auto_all", position: 1,
  instructions: "Any email that introduces a potential customer who wants to buy or get a quote",
  actions: [{ type: "label", params: { label: "Lead" } }, { type: "star" }],
  leadSource: {
    trustedSenders: ["notifications@forms.example"],
    template: { subject: "Thanks for getting in touch, {{first_name}}", body: "Hi {{first_name}},\n\nThanks for reaching out. I got your message and will reply with details shortly.\n\nBest,\nThe team" },
    dailyCap: 20,
  },
});

await upsertRule(db, "acct_dev", {
  ...base, id: "rule_newsletters", name: "Newsletters", kind: "standard", trustLevel: "auto_reversible", position: 2,
  instructions: "Newsletters, promotions and marketing emails",
  actions: [{ type: "label", params: { label: "Newsletter" } }, { type: "archive" }],
});

console.log(`Seeded sandbox account ${email} with 3 rules`);
await db.close();
