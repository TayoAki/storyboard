// The one definition of a valid digest, shared by the routes. There is no recipient here on purpose: a digest only ever goes to the account's own address.
import { DIGEST_SECTIONS, isValidTimeZone } from "@app/core";
import { z } from "zod";

export const digestSchema = z
  .strictObject({
    name: z.string().trim().min(1, "Give the digest a name.").max(60, "Keep the name under 60 characters."),
    enabled: z.boolean(),
    sendTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Enter a time like 08:00."),
    weekdays: z.array(z.number().int().min(0).max(6)).min(1, "Choose at least one day of the week.").max(7),
    timezone: z.string().max(100).refine(isValidTimeZone, "Choose a time zone from the list."),
    sections: z.array(z.enum(DIGEST_SECTIONS)).min(1, "Choose at least one section."),
    sendWhenEmpty: z.boolean(),
    ruleScope: z.enum(["all", "chosen"]),
    ruleIds: z.array(z.string().max(100)).max(500),
  })
  .refine((digest) => digest.ruleScope === "all" || digest.ruleIds.length > 0, { message: "Choose at least one rule, or use all rules.", path: ["ruleIds"] });
