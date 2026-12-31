import { isTimeZone } from "@app/db";
import { z } from "zod";
import { SOURCE_OPTIONS, STATUS_OPTIONS } from "@/components/activity/filters";

/** Request shapes of the API. The OpenAPI document is generated from these same objects. */

export const enabledSchema = z.strictObject({ enabled: z.boolean() });
export const reorderSchema = z.strictObject({ ids: z.array(z.string().min(1).max(100)).min(1).max(500) });

/** The only things an approval may change: the text. There is no field for the recipient. */
export const editedSchema = z.strictObject({ subject: z.string().max(300).optional(), body: z.string().max(10000).optional(), value: z.string().max(1000).optional().describe("Another text for the field the AI filled in: a label, folder, category or note. Held to the rule's own limits.") });
export const approveSchema = z.strictObject({ edited: editedSchema.optional() });
export const BULK_MAX = 200;
export const bulkSchema = z.strictObject({
  items: z.array(z.strictObject({ id: z.string().min(1).max(100), decision: z.enum(["approve", "reject"]), edited: editedSchema.optional() })).min(1).max(BULK_MAX),
});

export const rescheduleSchema = z.strictObject({ runAt: z.iso.datetime({ offset: true, error: "Use a time like 2026-03-10T09:00:00Z." }) });

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use a day like 2026-03-10.").refine((value) => !Number.isNaN(Date.parse(value)), "That day does not exist.");
const values = (options: { value: string }[]) => options.map((option) => option.value) as [string, ...string[]];

/** The filters of the Activity screen, as query parameters. */
export const activityQuerySchema = z.strictObject({
  status: z.enum(values(STATUS_OPTIONS)).optional(),
  rule: z.string().min(1).max(100).optional(),
  source: z.enum(values(SOURCE_OPTIONS)).optional(),
  from: day.optional(),
  to: day.optional(),
  tz: z.string().refine((value) => isTimeZone(value), "Use a time zone name like Europe/Berlin.").optional(),
  undoable: z.enum(["true", "false"]).optional(),
  q: z.string().trim().min(1).max(200).optional(),
  limit: z.string().optional(),
  cursor: z.string().optional(),
});

export const sendersQuerySchema = z.strictObject({ status: z.enum(["new", "kept", "unsubscribed"]).optional(), limit: z.string().optional(), cursor: z.string().optional() });
export const insightsQuerySchema = z.strictObject({ days: z.enum(["7", "30", "90"]).optional() });
export const pageQuerySchema = z.strictObject({ limit: z.string().optional(), cursor: z.string().optional() });
