import { teamsCommand } from "@app/core";
import { endTeamsChat, mailboxHas, sayInTeams, takeTeamsMessage, teamsActive, teamsCards, teamsChat, withActor, type Db } from "@app/db";
import { accessProblem } from "@/lib/auth/access";
import { settle, think } from "@/lib/outside/talk";
import { teamsAnswer, teamsSettled, teamsText } from "./words";

/**
 * The assistant in Microsoft Teams: the same one, with the same tools, limits
 * and cards, in the chat a person has with themselves. There are no buttons
 * there, so a card is answered with "yes" or "no". Those two words are read
 * here, by plain code: the model never decides that somebody agreed.
 */
export const TEAMS_HELP = "Write “Inbox” and then what you want. For example:\n• Inbox, what needs an answer today?\n• Inbox, archive the newsletters\n• Inbox, tell Ana that Friday works\n\nWhen something should change, I show you first what it is, and you answer yes or no. Write “Inbox, new” to start a new conversation.";

export async function hearTeams(db: Db, origin: string, messageId: string): Promise<void> {
  const who = await takeTeamsMessage(db, messageId);
  if (!who) return;
  const say = async (html: string) => { await sayInTeams(db, who.talkId, html); await teamsActive(db, who.talkId); };
  const problem = !(await mailboxHas(db, who.account.id, "chat")) ? "Your plan does not include Teams. Whoever looks after the plan can change it in the app." : accessProblem(who.actor, "act");
  if (problem) return sayInTeams(db, who.talkId, teamsText(problem));
  const command = teamsCommand(who.text);
  if (command.kind === "help") return say(teamsText(TEAMS_HELP));
  if (command.kind === "new") {
    await endTeamsChat(db, who.talkId);
    return say("A new conversation. What can I do?");
  }
  if (command.kind === "press" && (who.cards.length > 0 || command.card)) {
    if (!who.cards.length) return say("There is nothing open to say that to. Ask me again.");
    if (!command.card && who.cards.length > 1) return say(teamsText(`Which one? Write “${command.yes ? "yes" : "no"} 1” to “${command.yes ? "yes" : "no"} ${who.cards.length}”.`));
    const cardId = who.cards[(command.card ?? 1) - 1];
    if (!cardId) return say(teamsText(`There is no number ${command.card}.`));
    const result = await settle(db, who, { cardId, yes: command.yes, place: "teams" });
    if (result.state === "used") return say("That was answered already, or it is more than a day old. Ask me again.");
    if (result.state === "refused") return say(teamsText(result.error));
    // The numbers of the others stay as they were shown. A single one is done with.
    if (who.cards.length === 1) await teamsCards(db, who.talkId, []);
    return say(teamsSettled(result.card, result.text, result.link && { href: origin + result.link.path, text: result.link.text }));
  }
  const answer = await withActor(who.actor, async () => think(db, who, { chatId: await teamsChat(db, who.talkId), text: who.text, place: "teams" }));
  const { html, pressable } = teamsAnswer(answer.text, answer.cards, `${origin}/assistant?chat=${answer.chatId}`);
  await teamsCards(db, who.talkId, pressable);
  await say(html);
}
