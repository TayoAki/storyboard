import { z } from "zod";

/** What the sequence editor sends. The details are checked in packages/db/src/sequences.ts, which answers with one message per field. */
export const sequenceSchema = z.object({
  name: z.string().max(300), autoSend: z.boolean(), dailyCap: z.number(), sendDays: z.array(z.number()).max(7), sendFrom: z.string().max(5), sendUntil: z.string().max(5), closingLine: z.string().max(2000).nullish(), enrollRuleId: z.string().max(100).nullish(), version: z.number().optional(),
  steps: z.array(z.object({ id: z.string().max(100).optional(), waitHours: z.number(), mode: z.enum(["draft", "send"]), subject: z.string().max(1000), body: z.string().max(20_000) })).max(50),
});
