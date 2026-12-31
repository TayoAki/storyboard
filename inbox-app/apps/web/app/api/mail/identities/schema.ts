import { z } from "zod";

export const identitySchema = z.object({ email: z.string().max(254), name: z.string().max(200), signatureId: z.string().max(100).nullable().default(null), isDefault: z.boolean() });
