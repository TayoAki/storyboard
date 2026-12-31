"use client";

import { createContext, useContext, type ReactNode } from "react";
import { Alert } from "@/components/ui";

/**
 * What this person may do in the mailbox on screen, so the mail screens leave
 * out buttons that would only be refused. A courtesy: the server decides
 * (lib/auth/access.ts). `mailbox` stands for its settings, such as signatures.
 */
export type MailRights = { act: boolean; send: boolean; mailbox: boolean };
type Right = keyof MailRights;
const Context = createContext<MailRights>({ act: true, send: true, mailbox: true });
export const useMailRights = () => useContext(Context);
export const MailRightsProvider = ({ value, children }: { value: MailRights; children: ReactNode }) => <Context value={value}>{children}</Context>;

/** Shown only to those who may do it. */
export const IfMay = ({ need, children }: { need: Right; children: ReactNode }) => (useMailRights()[need] ? <>{children}</> : null);

const WHO: Record<Right, string> = {
  act: "You are a viewer in this mailbox, so you can look but not change it.",
  send: "In this mailbox you may not send email, and this decides what is sent or in whose name.",
  mailbox: "Only the owner and admins can change this.",
};
/** A form everybody may see and only some may use: for the others it is there, but nothing in it can be pressed. */
export function FormFor({ need, children }: { need: Right; children: ReactNode }) {
  if (useMailRights()[need]) return <>{children}</>;
  return (
    <>
      <Alert tone="info" style={{ marginBottom: "var(--s-4)" }}>{WHO[need]}</Alert>
      <fieldset disabled style={{ border: 0, margin: 0, padding: 0, minWidth: 0 }}>{children}</fieldset>
    </>
  );
}
