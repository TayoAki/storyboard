import type { Db } from "@app/db";
import { createSandboxStore, requestTranslation, saveAbsence, saveIdentity, saveMailSearch, saveMailTab, saveSignature, setSandboxHtml, snoozeThreads } from "@app/db";
import { OWNER } from "./helpers";
import * as absence from "../app/api/mail/absences/[id]/route";
import * as identity from "../app/api/mail/identities/[id]/route";
import * as formatted from "../app/api/mail/messages/[id]/formatted/route";
import * as frame from "../app/api/mail/messages/[id]/frame/route";
import * as search from "../app/api/mail/searches/[id]/route";
import * as signature from "../app/api/mail/signatures/[id]/route";
import * as snooze from "../app/api/mail/snoozes/[id]/route";
import * as tab from "../app/api/mail/tabs/[id]/route";
import * as translation from "../app/api/mail/translations/[id]/route";

/** The mail client's things for auth-isolation-routes.test.ts: one of each, all the first person's. */
export async function mailFixtures(db: Db, accountId: string, owner: string) {
  const id = (result: { ok: true; id: string } | { ok: false; error: string } | null) => {
    if (!result?.ok) throw new Error(`A mail fixture could not be made: ${result?.error}`);
    return result.id;
  };
  const htmlMessage = "m_private_html";
  await createSandboxStore(db, accountId).insert({
    id: htmlMessage, threadId: "t_html", kind: "inbound", fromName: null, fromEmail: "secret@supplier.test", toEmail: owner, subject: "Private formatted", body: "Private words", labels: [], archived: false, isRead: true, starred: false, authPass: true, createdAt: new Date(),
  });
  await setSandboxHtml(db, accountId, htmlMessage, "<p>Private words</p>");
  await snoozeThreads(db, { accountId, until: new Date(Date.now() + 86_400_000), threads: [{ threadId: "t_html", subject: "Private snooze" }] });
  const [snoozed] = await db.query<{ id: string }>("select id from mail_snoozes where mail_account_id = $1", [accountId]);
  const translated = await requestTranslation(db, { accountId, messageId: htmlMessage, subject: "Private formatted", language: "French" });
  await db.query("update mail_translations set status = 'done', text = 'Private translation' where id = $1", [translated!.id]);
  return {
    htmlMessage, snoozed: snoozed!.id, translated: translated!.id,
    mailTab: id(await saveMailTab(db, accountId, { name: "Private tab", search: { from: ["supplier.test"] } })),
    mailSearch: id(await saveMailSearch(db, accountId, { name: "Private search", search: { q: "secret" } })),
    signature: id(await saveSignature(db, accountId, { name: "Private signature", body: "Private name", forNew: false, forReplies: false })),
    identity: id(await saveIdentity(db, accountId, { email: owner, name: "Private name", isDefault: false }, [{ email: owner, primary: true }])),
    absence: id(await saveAbsence(db, accountId, { name: "Private absence", firstDay: null, lastDay: null, body: "Private reply", audience: "known", dailyCap: 5 })),
  };
}

const NAMED = { name: "Taken over", search: { from: ["x.test"] } };
const ABSENCE = { name: "Taken over", firstDay: null, lastDay: null, body: "x", audience: "everyone", dailyCap: 5 };
export const MAIL_ATTEMPTS = [
  { name: "formatted email", module: formatted, method: "GET", id: "htmlMessage" },
  { name: "formatted email in its frame", module: frame, method: "GET", id: "htmlMessage" },
  { name: "another snooze time", module: snooze, method: "PUT", id: "snoozed", body: { choice: "week" } },
  { name: "end a snooze", module: snooze, method: "DELETE", id: "snoozed" },
  { name: "inbox tab", module: tab, method: "PUT", id: "mailTab", body: NAMED },
  { name: "delete an inbox tab", module: tab, method: "DELETE", id: "mailTab" },
  { name: "saved mail search", module: search, method: "PUT", id: "mailSearch", body: NAMED },
  { name: "delete a saved mail search", module: search, method: "DELETE", id: "mailSearch" },
  { name: "sender name", module: identity, method: "PUT", id: "identity", body: { email: OWNER, name: "Taken over", signatureId: null, isDefault: true } },
  { name: "delete a sender name", module: identity, method: "DELETE", id: "identity" },
  { name: "signature", module: signature, method: "PUT", id: "signature", body: { name: "Taken over", body: "x", forNew: true, forReplies: true } },
  { name: "delete a signature", module: signature, method: "DELETE", id: "signature" },
  { name: "translation", module: translation, method: "GET", id: "translated" },
  { name: "delete a translation", module: translation, method: "DELETE", id: "translated" },
  { name: "absence", module: absence, method: "PUT", id: "absence", body: ABSENCE },
  { name: "end an absence", module: absence, method: "DELETE", id: "absence" },
] as const;
