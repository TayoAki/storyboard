import { z } from "zod";
import { line, moment, paragraphs, reason } from "./shared";

export const announcement = {
  title: line("The title", 120), body: paragraphs("The text", 1000), tone: z.enum(["info", "warn", "bad"], "Choose how it looks."),
  startsAt: moment, endsAt: moment, reason,
};
export const endsAfterStart = (input: { startsAt: Date | null; endsAt: Date | null }) => !input.endsAt || input.endsAt > (input.startsAt ?? new Date());
export const ENDS_FIRST = { message: "It has to end after it starts, and not in the past." };
