"use client";

import { SETUP_CATEGORIES } from "@app/core";
import { useState } from "react";
import { Icon } from "@/components/ui";
import type { Choices } from "./CategoriesStep";

/** Made-up emails, so that every choice has something to show. */
const MAIL: { id: string; category: string | null; from: string; subject: string; text: string; time: string }[] = [
  { id: "1", category: "reply", from: "Maria Lindqvist", subject: "Can we move Thursday’s delivery?", text: "Could it come on Friday morning", time: "09:41" },
  { id: "2", category: "calendar", from: "Ana Ruiz", subject: "Invitation: Project kickoff", text: "Tuesday 12 January, 10:00", time: "09:20" },
  { id: "3", category: "marketing", from: "Papertrail Shop", subject: "20% off until Sunday", text: "Our winter sale is on", time: "08:58" },
  { id: "4", category: "newsletters", from: "The Weekly Field", subject: "Five ideas for a slower January", text: "This week: five ideas", time: "08:30" },
  { id: "5", category: "reply", from: "Jo Marsh", subject: "Two questions on the contract", text: "Before I sign, could you", time: "08:12" },
  { id: "6", category: "cold", from: "Tom Avery", subject: "Quick question about your lead flow", text: "I help companies like yours", time: "07:55" },
  { id: "7", category: "receipts", from: "Skylane Air", subject: "Your receipt for Lisbon", text: "Total paid: $184.00", time: "07:31" },
  { id: "8", category: "notifications", from: "Boardwalk", subject: "Three cards moved to Done", text: "Website relaunch", time: "07:02" },
  { id: "9", category: "security", from: "Cloudnotes", subject: "New sign-in from Chrome", text: "If this was you, all is well", time: "06:48" },
  { id: "10", category: null, from: "Lena Okafor", subject: "Photos from Saturday", text: "Finally got round to these", time: "Yesterday" },
];

/** A small inbox that does what the choices say. Nothing in it can be pressed except the tabs. */
export function InboxPreview({ choices, pointed }: { choices: Choices; pointed: string | null }) {
  const [tab, setTab] = useState("all");
  const choice = (id: string | null) => (id ? (choices[id] ?? "none") : "none");
  const away = (mail: (typeof MAIL)[number]) => choice(mail.category) === "archive";
  const inInbox = MAIL.filter((mail) => !away(mail));
  const tabs = SETUP_CATEGORIES.filter((category) => ["reply", "newsletters", "calendar", "receipts"].includes(category.id) && choice(category.id) !== "none");
  const at = tabs.some((entry) => entry.id === tab) ? tab : "all";
  const shown = (mail: (typeof MAIL)[number]) => (at === "all" ? !away(mail) : mail.category === at);
  const count = (id: string) => MAIL.filter((mail) => mail.category === id).length;
  return (
    <section className="ob-inbox" aria-label="What your inbox would look like">
      <div className="ob-inbox-bar" aria-hidden="true"><i /><i /><i /></div>
      <div className="ob-inbox-body">
        <ul className="ob-inbox-nav" aria-hidden="true">
          <li data-on><Icon name="inbox" size={15} />Inbox<b>{inInbox.length}</b></li>
          <li><Icon name="star" size={15} />Starred{choice("security") !== "none" && <b>1</b>}</li>
          <li><Icon name="send" size={15} />Sent</li>
          <li><Icon name="edit" size={15} />Drafts</li>
          <li data-moved={MAIL.length - inInbox.length || undefined}><Icon name="archive" size={15} />Archive<b>{MAIL.length - inInbox.length || ""}</b></li>
        </ul>
        <div className="ob-inbox-main">
          <div className="ob-inbox-tabs">
            {[{ id: "all", name: "All", n: null }, ...tabs.map((entry) => ({ id: entry.id, name: entry.name, n: count(entry.id) }))].map((entry) => (
              <button key={entry.id} type="button" aria-pressed={at === entry.id} onClick={() => setTab(entry.id)}>{entry.name}{entry.n !== null && <b>{entry.n}</b>}</button>
            ))}
          </div>
          <ul>
            {MAIL.map((mail) => {
              const category = SETUP_CATEGORIES.find((entry) => entry.id === mail.category);
              const labelled = category && choice(category.id) !== "none";
              const out = !shown(mail);
              return (
                <li key={mail.id} className="ob-inbox-row" data-out={out || undefined} data-point={(pointed && pointed === mail.category) || undefined} aria-hidden={out || undefined}>
                  <div>
                    <span className="ob-inbox-from">{mail.from}</span>
                    <span className="ob-inbox-subject">{mail.subject}<em> {mail.text}</em></span>
                    {category && <span className="film-chip ob-inbox-chip" data-hue={category.hue} data-off={!labelled || undefined}>{category.label}</span>}
                    <span className="ob-inbox-time">{mail.time}</span>
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      </div>
    </section>
  );
}
