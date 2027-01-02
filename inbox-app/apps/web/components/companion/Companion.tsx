"use client";

import type { FrontendTool } from "@copilotkit/core";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { z } from "zod";
import { cardFrom } from "@/lib/companion/cards";
import { IconButton, Spinner, type ShellNavItem } from "@/components/ui";
import { CompanionCardView, type Outcome } from "./Cards";
import { answerIn, useConversation, type Turn } from "./conversation";
import { EarlierChats } from "./EarlierChats";
import { lookAtPage, seenElement } from "./page-look";
import { dismissPointer, pointAt } from "./Pointer";
import { reachable, startersFor, WORKING } from "./words";
import { RichText } from "./RichText";
import { TalkBar, TalkButton, TalkStarter } from "./TalkBar";
import { useTalk } from "./useTalk";
import { MicButton } from "@/components/voice/MicButton";
import { ASK_ASSISTANT, takeQuestion, useVoice } from "@/components/voice/registry";
import { hush, say } from "@/components/voice/speech";

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const SPEAK = "companion-speak";
/** Told to the assistant with each question of a spoken conversation. */
const SPOKEN = "The person is talking with you by voice and hears your answer; their words came from speech recognition, so a name may be misspelt. Answer the way people talk: one or two short sentences, no lists, no links, no formatting. Name at most three things and offer to go on. When you show a card for a change to mail, a task or a draft, say in a few words what it does and ask whether to go ahead: a spoken yes presses it. Other cards need a press on their button.";

/** The assistant's panel: what was said, its cards, and the box to type or talk in. Loaded when it is first opened. */
export default function Companion({ accountId, name, nav, place, onClose }: { /** The Chat screen, when that is open: the assistant fills it. */ place: HTMLElement | null; accountId: string; name: string | null; nav: ShellNavItem[]; onClose: () => void }) {
  const router = useRouter();
  const pathname = usePathname() ?? "/";
  const query = useSearchParams();
  const here = useRef(pathname);
  here.current = pathname;
  const [text, setText] = useState("");
  const [aloud, setAloud] = useState(false);
  const [earlier, setEarlier] = useState(false);
  const shell = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const box = shell.current;
    if (!place || !box) return;
    // Laid over the screen's own place, which moves when the sidebar or the window does.
    const fit = () => { const { left, top, width, height } = place.getBoundingClientRect(); Object.assign(box.style, { left: `${left}px`, top: `${top + window.scrollY}px`, width: `${width}px`, height: `${height}px` }); };
    fit();
    const watch = new ResizeObserver(fit);
    watch.observe(place);
    watch.observe(document.body);
    input.current?.focus();
    return () => { watch.disconnect(); box.removeAttribute("style"); };
  }, [place]);
  const input = useRef<HTMLTextAreaElement>(null);
  const log = useRef<HTMLDivElement>(null);
  useEffect(() => {
    setAloud(localStorage.getItem(SPEAK) === "1");
    input.current?.focus();
    return () => {
      hush();
      dismissPointer();
    };
  }, []);

  const tools = useMemo<FrontendTool<any>[]>(() => [
    { name: "look_at_page", description: "See the screen the person is looking at: its address and the numbered buttons, links, fields and headings. Look again after going to another screen.", parameters: z.object({}), handler: async () => lookAtPage() },
    {
      name: "point_at", description: "Fly a small pointer to one thing on the screen and show a few words beside it. It does not press it.",
      parameters: z.object({ number: z.number().int().describe("Its number in the latest look_at_page"), say: z.string().max(120).describe("A few words shown beside it, for example: Press here to make a rule") }),
      handler: async ({ number, say }: { number: number; say: string }) => {
        const element = seenElement(number);
        if (!element) return { error: "That is no longer on the screen. Look again." };
        await pointAt(element, say);
        await pause(900); // long enough to be seen before the next one
        return { pointed: true };
      },
    },
    {
      name: "go_to", description: "Open another screen of this app for the person. Use an address from the list of screens, or /mail/thread/<threadId> for a conversation.",
      parameters: z.object({ address: z.string().max(400) }),
      handler: async ({ address }: { address: string }) => {
        if (!reachable(address, nav)) return { error: "There is no such screen. Use an address from the list." };
        const before = here.current;
        router.push(address);
        for (let i = 0; i < 40 && here.current === before && before !== address.split("?")[0]; i++) await pause(150);
        await pause(500);
        return lookAtPage();
      },
    },
  ], [nav, router]);

  const talking = useRef(false);
  const context = () => JSON.stringify({ ...(talking.current ? { spoken: SPOKEN } : {}), address: pathname + (query.size ? `?${query}` : ""), title: document.querySelector("h1")?.textContent?.slice(0, 120), screens: nav.map((item) => `${item.label}: ${item.href}`) });
  const chat = useConversation({ storageKey: `companion:${accountId}`, tools, context: typeof document === "undefined" ? "" : context(), onAnswer: (answer) => void (aloud && !talking.current && say(answer, 700)) });

  const talk = useTalk(log, { send: chat.send, stop: chat.stop, answer: chat.busy ? answerIn(chat.messages) : "" });
  talking.current = talk.state !== null;

  useEffect(() => {
    const box = log.current;
    if (box) box.scrollTop = box.scrollHeight;
  }, [chat.messages, chat.busy, chat.error, talk.state === null]);

  const send = (value: string) => {
    if (!value.trim() || chat.busy) return;
    hush();
    talk.forget();
    setText("");
    void chat.send(value);
  };
  // Asked aloud, from any screen: taken as soon as the conversation is ready.
  // A chat named in the address: that is how an answer in Slack opens here.
  const wanted = place ? query.get("chat") : null;
  const { open: openChat, ready } = chat;
  const opening = useRef(openChat);
  opening.current = openChat;
  useEffect(() => {
    if (!wanted || !ready) return;
    router.replace("/assistant");
    void opening.current(wanted);
  }, [wanted, ready, router]);
  const asking = useRef(send);
  asking.current = send;
  const free = chat.ready && !chat.busy;
  useEffect(() => {
    if (!free) return;
    const take = () => { const question = takeQuestion(); if (question) asking.current(question); };
    take();
    window.addEventListener(ASK_ASSISTANT, take);
    return () => window.removeEventListener(ASK_ASSISTANT, take);
  }, [free]);
  useVoice("assistant", {
    waiting: () => {
      const open = [...(log.current?.querySelectorAll<HTMLElement>(".companion-card:not([data-settled])") ?? [])];
      const card = open.length === 1 ? open[0]! : null;
      return card && { id: card.dataset.card ?? "", safe: card.dataset.spoken === "yes", title: card.querySelector("h3, strong")?.textContent ?? "Done" };
    },
    accept: () => log.current?.querySelector<HTMLButtonElement>(".companion-card:not([data-settled]) [data-accept]")?.click(),
    decline: () => log.current?.querySelector<HTMLButtonElement>(".companion-card:not([data-settled]) [data-decline]")?.click(),
  });
  const last = chat.messages.at(-1);
  const working = chat.busy ? WORKING[last?.toolCalls?.at(-1)?.function.name ?? ""] ?? "Thinking" : null;

  return (
    <aside ref={shell} className="companion" data-companion data-page={place ? "" : undefined} data-busy={chat.busy || talk.state !== null || undefined} data-empty={chat.messages.length === 0 || undefined} aria-label="Assistant" onKeyDown={(event) => event.key === "Escape" && !place && !event.defaultPrevented && onClose()}>
      <header className="companion-head">
        <strong>Assistant</strong>
        {!talk.state && <IconButton size="sm" icon={aloud ? "volume" : "volume-off"} label={aloud ? "Stop reading answers aloud" : "Read answers aloud"} aria-pressed={aloud} onClick={() => { const next = !aloud; setAloud(next); localStorage.setItem(SPEAK, next ? "1" : "0"); if (!next) hush(); }} />}
        {chat.messages.length > 0 && <IconButton size="sm" icon="plus" label="New chat" onClick={() => { hush(); dismissPointer(); chat.clear(); input.current?.focus(); }} />}
        <IconButton size="sm" icon="clock" label="Earlier chats" onClick={() => setEarlier(true)} />
        {!place && <IconButton size="sm" icon="close" label="Close the assistant" onClick={onClose} />}
      </header>

      <div className="companion-log" ref={log} role="log" aria-live="polite" aria-busy={chat.busy} tabIndex={0} aria-label="Conversation">
        {chat.messages.length === 0 && (
          <div className="companion-empty">
            <h2>{name ? `Hello, ${name}` : "Hello"}</h2>
          </div>
        )}
        {chat.messages.map((message) => <Bubble key={message.id} message={message} all={chat.messages} onNote={chat.note} />)}
        {working && <p className="companion-working"><Spinner size="sm" /> {working}</p>}
        {chat.error && <p className="companion-error" role="alert">{chat.error}</p>}
      </div>

      {talk.state ? <TalkBar talk={talk} working={working} /> : <form className="companion-form" onSubmit={(event) => { event.preventDefault(); send(text); }}>
        {talk.ended && <p className="ui-muted" role="status">{talk.ended}</p>}
        <div>
          <textarea
            ref={input} rows={2} value={text} maxLength={4000} aria-label="Message to the assistant" placeholder="Ask me anything"
            onChange={(event) => setText(event.target.value)}
            onKeyDown={(event) => { if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); send(text); } }}
          />
          <MicButton box={input} disabled={chat.busy} onWords={send} />
          <TalkButton talk={talk} disabled={chat.busy} />
          {chat.busy ? <IconButton icon="stop" label="Stop" onClick={chat.stop} /> : <IconButton type="submit" icon="send" variant="primary" label="Send" disabled={!text.trim()} />}
        </div>
      </form>}
      {chat.messages.length === 0 && !talk.state && (
        <div className="companion-starters">
          <TalkStarter talk={talk} />
          {startersFor(pathname).map((starter) => <button key={starter} type="button" className="companion-starter" onClick={() => send(starter)}>{starter}</button>)}
          <p>I suggest; you press the button.</p>
        </div>
      )}
      {earlier && <EarlierChats current={chat.chatId.current} onClose={() => setEarlier(false)} onOpen={(id) => { setEarlier(false); void chat.open(id); }} onDeleted={(id) => id === chat.chatId.current && chat.clear()} />}
    </aside>
  );
}

function Bubble({ message, all, onNote }: { message: Turn; all: Turn[]; onNote: (toolCallId: string, change: Record<string, unknown>) => void }) {
  if (message.role === "user") return <p className="companion-said"><span className="ui-sr-only">You: </span>{String(message.content)}</p>;
  if (message.role === "assistant") return typeof message.content === "string" && message.content ? <div className="companion-answer"><RichText text={message.content} /></div> : null;
  if (message.role !== "tool" || !message.toolCallId) return null;
  const name = all.flatMap((entry) => entry.toolCalls ?? []).find((call) => call.id === message.toolCallId)?.function.name ?? "";
  const card = cardFrom(name, message.content);
  if (!card) return null;
  const { outcome, runId } = JSON.parse(String(message.content)) as { outcome?: Outcome; runId?: string };
  return <CompanionCardView card={card} outcome={outcome} runId={runId} onNote={(change) => onNote(message.toolCallId!, change)} />;
}
