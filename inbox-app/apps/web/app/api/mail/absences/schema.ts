import { VACATION_AUDIENCES } from "@app/core";
import { z } from "zod";

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable();
export const absenceSchema = z.object({ name: z.string().max(200), firstDay: day, lastDay: day, body: z.string().max(20_000), audience: z.enum(VACATION_AUDIENCES), dailyCap: z.number().int() });
