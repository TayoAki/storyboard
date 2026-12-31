import { z } from "zod";

/** What the form for a person sends. */
export const personSchema = z.object({
  name: z.string().max(300).nullish(), emails: z.array(z.string().max(300)).min(1).max(20), primary: z.string().max(300).optional(), companyId: z.string().max(100).nullish(), companyName: z.string().max(300).nullish(),
  jobTitle: z.string().max(300).nullish(), phone: z.string().max(100).nullish(), fields: z.record(z.string().max(100), z.union([z.string().max(1000), z.boolean(), z.number(), z.null()])).optional(),
});
