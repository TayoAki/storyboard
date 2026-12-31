import { z } from "zod";

export const signatureSchema = z.object({ name: z.string().max(200), body: z.string().max(5000), forNew: z.boolean(), forReplies: z.boolean() });
