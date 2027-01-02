import { emailHtmlToText, TEAMS_MARK } from "@app/core";
import {
  AppCallError, appsFromEnv, AppsError, hearNotes, newTeamsSecret, saveTeamsSub, signTeams, takeTeamsAnswer, teamsAnswerWent, teamsFailed, teamsTalk, TEAMS_JOBS, wakeTeams, type AppsClient, type Db, type TeamsNote, type TeamsTalk,
} from "@app/db";
import { registerHandler } from "../hooks";
import type { Engine } from "../pipeline";

/**
 * The chat a person has with themselves in Microsoft Teams, read and written
 * through Composio. Written from the published descriptions of its actions,
 * and NOT run against a real Teams yet.
 *
 * Microsoft is asked to say when something is written. It may refuse that for
 * this kind of chat, so the app also looks by itself: every few seconds during
 * a conversation, every few minutes otherwise, and only once an hour where
 * Microsoft has shown that it does tell us.
 */
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const SELF_CHAT = "/chats/48:notes/messages";
export const lookAgain = (talk: Pick<TeamsTalk, "active_until" | "pushed_at" | "failures">, now = Date.now()): number => {
  if (talk.failures > 0) return Math.min(5 * 2 ** Math.min(talk.failures, 10), 6 * 60) * MINUTE;
  const talking = (talk.active_until?.getTime() ?? 0) > now;
  return talk.pushed_at ? (talking ? MINUTE : 60 * MINUTE) : talking ? 10_000 : 5 * MINUTE;
};
const clientOf = (engine: Engine): AppsClient => {
  const apps = engine.apps === undefined ? appsFromEnv() : engine.apps;
  if (!apps) throw new AppsError("Apps are not set up on this server (COMPOSIO_API_KEY is missing).", 503);
  return apps;
};
const targetOf = (talk: TeamsTalk) => ({ connectionId: talk.connection_id, app: "microsoft_teams", appAccountId: talk.app_account_id });
/** The address of this app, where Microsoft can reach it. */
const origin = (): string | null => { try { return new URL(process.env.APP_URL ?? "").origin; } catch { return null; } };

function notesOf(data: any): TeamsNote[] {
  const list: any[] = [data?.messages, data?.value, data].find(Array.isArray) ?? [];
  return list.flatMap((item) => {
    const at = new Date(item?.created_date_time ?? item?.createdDateTime ?? NaN);
    const type = item?.message_type ?? item?.messageType ?? "message";
    const content = item?.body?.content;
    if (!item?.id || Number.isNaN(at.getTime()) || type !== "message" || typeof content !== "string") return [];
    const html = (item.body.content_type ?? item.body.contentType ?? "html") !== "text";
    return [{ id: String(item.id), at, text: html ? emailHtmlToText(content) : content }];
  });
}

/** Ask Microsoft to tell us, or ask again before it ends. Nothing depends on it. */
async function arrange(db: Db, apps: AppsClient, talk: TeamsTalk): Promise<void> {
  const home = origin();
  const now = Date.now();
  if (!home?.startsWith("https://") || (talk.sub_id ? talk.sub_expires_at!.getTime() > now + DAY : (talk.sub_retry_at?.getTime() ?? 0) > now)) return;
  const expiresAt = new Date(now + 2 * DAY + 12 * 60 * MINUTE); // three days are the most
  try {
    if (talk.sub_id) await apps.call(targetOf(talk), "MICROSOFT_TEAMS_UPDATE_SUBSCRIPTION", { subscription_id: talk.sub_id, expiration_date_time: expiresAt.toISOString() }, 30_000);
    const made = talk.sub_id ? { id: talk.sub_id } : await apps.call(targetOf(talk), "MICROSOFT_TEAMS_CREATE_SUBSCRIPTION", {
      resource: SELF_CHAT, change_type: "created", notification_url: `${home}/api/teams/notify`, lifecycle_notification_url: `${home}/api/teams/notify`, client_state: await newTeamsSecret(db, talk.id), expiration_date_time: expiresAt.toISOString(),
    }, 30_000);
    if (!made?.id) throw new Error("No id came back");
    await saveTeamsSub(db, talk.id, { id: String(made.id), expiresAt });
  } catch (error) {
    console.error("[teams] no notices:", error instanceof Error ? error.message : error);
    await saveTeamsSub(db, talk.id, { retryAt: new Date(now + (talk.sub_id ? MINUTE : DAY)) });
  }
}

registerHandler(TEAMS_JOBS.listen, async (engine, job) => {
  const { db } = engine;
  const talk = await teamsTalk(db, String(job.payload.talkId));
  if (!talk || !talk.same) return;
  if (!talk.live) {
    if (talk.sub_id) await clientOf(engine).call(targetOf(talk), "MICROSOFT_TEAMS_DELETE_SUBSCRIPTION", { subscription_id: talk.sub_id }, 30_000).catch(() => {}); // it ends by itself within three days
    return void (await saveTeamsSub(db, talk.id, { retryAt: new Date() }));
  }
  try {
    if (talk.paused) throw new AppsError("Teams is paused. Resume it under Apps.", 409);
    const apps = clientOf(engine);
    await hearNotes(db, talk.id, notesOf(await apps.call(targetOf(talk), "MICROSOFT_TEAMS_LIST_MESSAGES_TO_SELF", { top: 20 }, 30_000)));
    await arrange(db, apps, talk);
  } catch (error) {
    await teamsFailed(db, talk.id, error instanceof AppsError ? error.message : "Teams could not be read.");
  }
  const now = (await teamsTalk(db, talk.id))!;
  await wakeTeams(db, talk.id, new Date(Date.now() + lookAgain(now)));
});

/** Only the web server may think. It is told the id of the message, signed. */
registerHandler(TEAMS_JOBS.ask, async (_engine, job) => {
  const home = origin();
  if (!home) throw new Error("APP_URL is not set for the worker, so nothing said in Teams can be answered");
  const id = String(job.payload.teamsMessageId);
  const answer = await fetch(`${home}/api/teams/heard`, { method: "POST", headers: { "content-type": "application/json", "x-teams-signature": signTeams(id) }, body: JSON.stringify({ id }), redirect: "error", signal: AbortSignal.timeout(15_000) });
  if (!answer.ok) throw new Error(`The web server did not take the message (${answer.status})`);
});

registerHandler(TEAMS_JOBS.send, async (engine, job) => {
  const { db } = engine;
  const id = String(job.payload.teamsMessageId);
  const message = await takeTeamsAnswer(db, id);
  const talk = message && (await teamsTalk(db, message.talk_id));
  if (!message || !talk?.live || !talk.same || talk.paused) return;
  try {
    const sent = await clientOf(engine).call(targetOf(talk), "MICROSOFT_TEAMS_SEND_MESSAGE_TO_SELF", { content: `<b>${TEAMS_MARK}</b> ${message.body}`, content_type: "html" }, 30_000);
    await teamsAnswerWent(db, id, { remoteId: sent?.id ? String(sent.id) : null });
  } catch (error) {
    // It may be there already after an unclear answer: saying nothing twice is better than saying it twice.
    const again = error instanceof AppCallError && !error.unclear && job.attempts < job.max_attempts;
    await teamsAnswerWent(db, id, again ? { again: true } : { failed: true });
    await teamsFailed(db, talk.id, error instanceof AppsError ? error.message : "Teams could not be written to.");
    if (again) throw error;
  }
});
