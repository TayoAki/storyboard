import { getDb, mailboxHas } from "@app/db";
import { z } from "zod";
import { refuse } from "../tasks/shared";

export { answer, readBody, refuse } from "../tasks/shared";
export const id = z.string().min(1).max(300);
/** Null when the plan has it. */
export const planLacks = async (accountId: string) => ((await mailboxHas(getDb(), accountId, "filing")) ? null : refuse(402, "Your plan does not include filing into projects and drives."));
