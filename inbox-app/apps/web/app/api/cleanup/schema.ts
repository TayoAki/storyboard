import { CLEANUP_RUN_CAP, MAX_CONDITIONS, SAFETY_MAX_DAYS, SAFETY_MIN_DAYS } from "@app/core";
import { NextResponse } from "next/server";
import { z } from "zod";

/**
 * The shapes the cleanup routes accept. These check form only; the meaning
 * (a sender that is an address or a domain, a safety window that is never
 * zero) is checked again by `parseCleanupCriteria` and `parseCleanupAction`
 * inside the commands, which is where the plain-English messages come from.
 */
const condition = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("older_than"), amount: z.number().int().min(1).max(3650), unit: z.enum(["days", "months"]) }).strict(),
  z.object({ kind: z.literal("from"), value: z.string().min(1).max(254) }).strict(),
  z.object({ kind: z.literal("label"), label: z.string().min(1).max(100), has: z.boolean() }).strict(),
  z.object({ kind: z.literal("read"), state: z.enum(["unread", "read"]) }).strict(),
  z.object({ kind: z.literal("bulk") }).strict(),
  z.object({ kind: z.literal("automated") }).strict(),
  z.object({ kind: z.literal("untouched") }).strict(),
]);

export const criteriaSchema = z
  .object({
    scope: z.enum(["inbox", "anywhere"]),
    mode: z.enum(["all", "any"]),
    conditions: z.array(condition).min(1, "Add at least one condition.").max(MAX_CONDITIONS),
    excludeStarred: z.boolean(),
    excludeReplied: z.boolean(),
    safetyDays: z.number().int().min(SAFETY_MIN_DAYS, "The safety window cannot be turned off.").max(SAFETY_MAX_DAYS),
  })
  .strict();

export const actionSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("archive") }).strict(),
  z.object({ kind: z.literal("mark_read") }).strict(),
  z.object({ kind: z.literal("archive_label"), label: z.string().trim().min(1, "Enter the label to add.").max(100) }).strict(),
]);

export const idSchema = z.string().min(1).max(100);

/** The fields of a saved cleanup. */
export const presetFields = {
  name: z.string().trim().min(1, "Give the cleanup a name.").max(80, "Give the cleanup a name of up to 80 characters."),
  criteria: criteriaSchema,
  action: actionSchema,
  schedule: z.enum(["off", "weekly", "monthly"]),
  scheduleCap: z.number().int().min(1).max(CLEANUP_RUN_CAP),
  /** A finished preview whose size the first scheduled run is compared with. */
  baselineScanId: idSchema,
};
/** A 400 with the first problem in words. */
export function refused(error: z.ZodError | string, status = 400): NextResponse {
  const message = typeof error === "string" ? error : (error.issues.find((issue) => issue.code === "custom" || /[A-Z].*\.$/.test(issue.message))?.message ?? "That request is not valid.");
  return NextResponse.json({ error: message, ...(typeof error === "string" ? {} : { issues: error.issues.map((issue) => ({ path: issue.path.join("."), message: issue.message })) }) }, { status });
}
