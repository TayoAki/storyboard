import type { MailProvider } from "@app/mail";
import { createSequence, enrollPeople, runUntilEmpty, setSequenceStatus, type Db, type SequenceInput } from "@app/db";
import { ACCOUNT, addRule, deliver, engineFor, fakePlanner, handlersFor } from "./harness";

export const FORM = "notifications@forms.example";
export const LEAD = "dana@acme.test";
export const run = (db: Db, wrap?: (provider: MailProvider) => MailProvider) => runUntilEmpty(db, handlersFor(engineFor(db, fakePlanner(), wrap)), { backoffSeconds: 0 });
/** The provider with some methods replaced. The original is passed in. */
export const patched = (change: (original: MailProvider) => Partial<MailProvider>) => (provider: MailProvider): MailProvider => {
  const own = change(provider) as any;
  return new Proxy(provider, { get: (target: any, name) => own[name] ?? (typeof target[name] === "function" ? target[name].bind(target) : target[name]) });
};

export const leadRule = (db: Db, extra: Record<string, unknown> = {}) =>
  addRule(db, {
    id: "rule_leads", name: "Website leads", kind: "lead_source", trustLevel: "auto_all",
    leadSource: { trustedSenders: [FORM], template: { subject: "Thanks {{first_name}}", body: "Hi {{first_name}}" }, dailyCap: 20 }, ...extra,
  });
export const leadMail = (db: Db, email = LEAD, extra: Record<string, unknown> = {}) =>
  deliver(db, { from: FORM, subject: "New enquiry", body: `Name: Dana Reed\nEmail: ${email}\nCompany: Acme\nMessage: Can we talk?`, ...extra });

export const SEQUENCE: SequenceInput = {
  name: "Follow up", autoSend: true, dailyCap: 10, sendDays: [0, 1, 2, 3, 4, 5, 6], sendFrom: "00:00", sendUntil: "23:59", closingLine: "Reply “stop” and I will not write again.", enrollRuleId: null,
  steps: [
    { waitHours: 48, mode: "send", subject: "A quick question, {{first_name}}", body: "Hi {{first_name}}, did you see my email?" },
    { waitHours: 72, mode: "send", subject: "", body: "One more try." },
  ],
};
export async function startSequence(db: Db, extra: Partial<SequenceInput> = {}) {
  const id = await createSequence(db, ACCOUNT, { ...SEQUENCE, ...extra }, "user_test");
  await setSequenceStatus(db, ACCOUNT, id, "active", "user_test");
  return id;
}
/** A lead from the trusted form, in the pipeline and in a sequence that may send. */
export async function leadInSequence(db: Db, extra: Partial<SequenceInput> = {}) {
  await leadRule(db);
  await leadMail(db);
  await run(db);
  const sequenceId = await startSequence(db, extra);
  const [lead] = await db.query("select id, contact_id from leads");
  const { started } = await enrollPeople(db, ACCOUNT, sequenceId, [{ contactId: lead.contact_id, leadId: lead.id }], { userId: "user_test" });
  return { sequenceId, leadId: lead.id as string, contactId: lead.contact_id as string, enrollmentId: started[0]! };
}
/** Let time pass: everybody's next step is due. What happened so far lies `hours` further back. */
export async function due(db: Db, hours = 100) {
  await db.query("update sequence_enrollments set run_at = now() - interval '1 second', anchor_at = anchor_at - make_interval(hours => $1), started_at = started_at - make_interval(hours => $1) where status = 'active'", [hours]);
  await db.query("update jobs set run_at = now() where type = 'sequence-step' and status = 'queued'");
}
export const enrollment = async (db: Db, id?: string) => (await db.query("select * from sequence_enrollments where $1::text is null or id = $1 order by started_at desc limit 1", [id ?? null]))[0];
export const sends = (db: Db) => db.query("select step_number, status, mode, mode_reason, to_email, subject, body, thread_id, error from sequence_sends order by created_at, step_number");
export const statuses = async (db: Db) => (await sends(db)).map((send) => send.status);
/** Emails that really left, without the lead rule's own. */
export const wentOut = (db: Db) => db.query("select to_email, subject, body, thread_id from sandbox_messages where kind = 'sent' and subject not like 'Thanks %' order by created_at");
export const draftsLeft = (db: Db) => db.query("select id, thread_id, subject from sandbox_messages where kind = 'draft' order by created_at");
