// What the report routes accept. There is no recipient anywhere on purpose: a report only ever goes to the account's own address.
import { REPORT_PERIODS, REPORT_SECTIONS } from "@app/core";
import { z } from "zod";

const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Enter a time like 08:00.");
const name = z.string().trim().min(1, "Give it a name.").max(80, "Keep the name under 80 characters.");

export const scanSchema = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("start"), back: z.enum(["3m", "12m", "36m", "all"]) }),
  z.strictObject({ action: z.enum(["stop", "resume", "update"]) }),
]);
export const hoursSchema = z.strictObject({ useWorkingHours: z.boolean(), days: z.array(z.number().int().min(0).max(6)).min(1, "Choose at least one day of the week.").max(7), start: time, end: time });
export const goalSchema = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("reply_within"), name, targetMinutes: z.number().int().min(5, "Choose at least 5 minutes.").max(43_200, "Choose at most 30 days."), targetPercent: z.number().int().min(1).max(100),
    workingHours: z.boolean(), scope: z.enum(["everyone", "person", "company"]), scopeValue: z.string().trim().max(320).nullable(),
  }),
  z.strictObject({ kind: z.literal("inbox_below"), name, targetCount: z.number().int().min(0).max(5000, "The inbox is counted up to 5,000 conversations.") }),
]);
export const savedSchema = z.strictObject({
  name, period: z.enum(REPORT_PERIODS), sections: z.array(z.enum(REPORT_SECTIONS)).min(1, "Choose at least one part."),
  schedule: z.strictObject({ every: z.enum(["off", "week", "month"]), weekday: z.number().int().min(0).max(6), monthDay: z.number().int().min(1).max(28), time }),
});
