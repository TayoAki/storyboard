import { formatFactsContext, formatProfileContext, formatRepliesContext, keepsWhatWasSaid, lightlyTidied, selectDraftContext } from "@app/core";
import { getDb, getMailPreferences, getMailThread, loadDraftingLibrary, voicePeople } from "@app/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { refuse } from "@/components/compose/server";
import { devAccessDenied, requireMember, type MailboxMember } from "@/lib/account";
import { useModel } from "@/lib/voice/allowed";
import { write } from "@/lib/voice/model";
import { gistPrompt, gistText, readGists, replyPrompt, replyText, rewritePrompt, rewriteText, tidyPrompt, tidyText } from "@/lib/voice/words";
import { readInput } from "../../mail/_input";

export const dynamic = "force-dynamic";
const words = z.string().trim().min(1).max(5000);
const thread = z.string().min(1).max(300);
const schema = z.discriminatedUnion("task", [
  z.object({ task: z.literal("tidy"), said: words }),
  z.object({ task: z.literal("reply"), said: words, threadId: thread }),
  z.object({ task: z.literal("rewrite"), how: words, text: z.string().trim().min(1).max(20_000) }),
  z.object({ task: z.literal("gist"), threadIds: z.array(thread).min(1).max(5) }),
]);
const MISSING = "That conversation was not found in this mailbox.";

/** The newest email somebody else wrote in a conversation of this mailbox. */
async function newestFrom(member: MailboxMember, threadId: string) {
  const found = await getMailThread(getDb(), member.account, threadId).catch(() => null);
  return found?.thread.messages.findLast((message) => !message.isOutbound) ?? found?.thread.messages.at(-1) ?? null;
}

/** The short texts around talking: what was dictated put straight, a reply from a few spoken words, a change to a text, and what an email says in a sentence. It only ever gives text back. */
export async function POST(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const member = await requireMember();
  const input = await readInput(request, schema, "That could not be read.");
  if ("refused" in input) return input.refused;
  const asked = input.value;
  const db = getDb();
  const { signal } = request;
  const names = async () => [...(await getMailPreferences(db, member.user.id)).voiceWords, ...(await voicePeople(db, member.account.id)).known];
  const done = (text: string) => NextResponse.json({ text }, { headers: { "cache-control": "no-store" } });

  if (asked.task === "tidy") {
    return useModel(db, member, "tidy", 0, async (model) => {
      const { text, used } = await write({ model, system: tidyPrompt(await names()), text: tidyText(asked.said), maxTokens: 2500, signal });
      return { used, answer: done(keepsWhatWasSaid(asked.said, text) ? text : lightlyTidied(asked.said)) };
    });
  }
  if (asked.task === "rewrite") {
    return useModel(db, member, "rewrite", 0, async (model) => {
      const { text, used } = await write({ model, system: rewritePrompt, text: rewriteText(asked.how, asked.text), maxTokens: 4000, signal });
      return { used, answer: done(text) };
    });
  }
  if (asked.task === "reply") {
    const mail = await newestFrom(member, asked.threadId);
    if (!mail) return refuse(404, MISSING);
    return useModel(db, member, "reply", 0, async (model) => {
      const { profile, replies, facts } = await loadDraftingLibrary(db, member.account.id);
      // Chosen by what the person said as well: "send her the price list" is in no email.
      const chosen = selectDraftContext({ subject: mail.subject, bodyText: `${asked.said}\n${mail.bodyText}` }, { replies, facts }, profile);
      const style = [formatProfileContext(profile), formatRepliesContext(chosen.replies), formatFactsContext(chosen.facts)].filter((part): part is string => !!part);
      const { text, used } = await write({ model, system: replyPrompt(style, await names()), text: replyText(asked.said, mail), maxTokens: 1200, signal });
      return { used, answer: done(text) };
    });
  }
  const mails = await Promise.all(asked.threadIds.map((id) => newestFrom(member, id)));
  const found = mails.filter((mail) => mail !== null);
  if (found.length === 0) return refuse(404, MISSING);
  return useModel(db, member, "gist", 0, async (model) => {
    const { text, used } = await write({ model, system: gistPrompt, text: gistText(found), maxTokens: 500, signal });
    const gists = readGists(text, found.length);
    return { used, answer: NextResponse.json({ gists: Object.fromEntries(asked.threadIds.flatMap((id, at) => (mails[at] ? [[id, gists[found.indexOf(mails[at])] ?? null]] : []))) }, { headers: { "cache-control": "no-store" } }) };
  });
}
