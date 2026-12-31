"use client";

import { createContext, useContext, type ReactNode } from "react";

/** How this person reads mail, for every part of the mail screens. The server reads it once per page. */
export type MailPrefs = { bodyFormat: "plain" | "formatted"; pictures: "ask" | "never"; textSize: 100 | 115 | 130; markRead: "opened" | "by_hand"; afterDone: "list" | "next"; translateTo: string; shortcutsOn: boolean; shortcuts: Record<string, string> };
const USUAL: MailPrefs = { bodyFormat: "plain", pictures: "ask", textSize: 100, markRead: "opened", afterDone: "list", translateTo: "English", shortcutsOn: true, shortcuts: {} };
const Context = createContext<MailPrefs>(USUAL);
export const useMailPrefs = () => useContext(Context);
export const MailPrefsProvider = ({ value, children }: { value: MailPrefs; children: ReactNode }) => <Context value={value}>{children}</Context>;
