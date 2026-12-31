import { cleanReason } from "@app/core";
import type { AdminResult, Operator } from "@app/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { currentOperator } from "@/components/admin/server";

/** Runs a change as the operator who asked for it. For anyone else the address does not exist. */
export async function asOperator<T extends z.ZodType>(request: Request, schema: T, run: (operator: Operator, body: z.output<T>) => Promise<AdminResult>): Promise<Response> {
  const operator = await currentOperator();
  if (!operator) return new Response(null, { status: 404 });
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "That could not be read." }, { status: 400 });
  const result = await run(operator, parsed.data);
  if (!result.ok) return NextResponse.json({ error: result.message }, { status: result.code === "not_found" ? 404 : 409 });
  return NextResponse.json(result, { headers: { "cache-control": "no-store" } });
}

export const reason = z.unknown().transform((value, ctx) => {
  const text = cleanReason(value);
  if (text === null) ctx.addIssue({ code: "custom", message: "Say why, in 5 to 500 characters. It goes in the admin log." });
  return text ?? "";
});
/** Text on one line. */
export const line = (name: string, max: number) => z.string({ error: `${name} is missing.` }).transform((text) => text.replace(/[\u0000-\u001f\u007f]+/g, " ").trim()).pipe(z.string().min(1, `${name} is missing.`).max(max, `${name} can have ${max} characters.`));
/** Text with line breaks. */
export const paragraphs = (name: string, max: number) => z.string({ error: `${name} is missing.` }).transform((text) => text.replace(/\r\n?/g, "\n").replace(/[\u0000-\u0009\u000b-\u001f\u007f]+/g, " ").trim()).pipe(z.string().min(1, `${name} is missing.`).max(max, `${name} can have ${max} characters.`));
/** Made by the form when it opens, so sending it twice makes one thing. */
export const requestId = z.string({ error: "Reload the page and try again." }).regex(/^[\w-]{8,80}$/, "Reload the page and try again.");
export const moment = z.iso.datetime({ offset: true, error: "That is not a date and time." }).transform((text) => new Date(text)).nullable();
export const onlyReason = z.object({ reason });
