import type { CommandResult } from "@app/db";
import { NextResponse } from "next/server";

const STATUS = { not_found: 404, not_applicable: 409, needs_confirmation: 409 } as const;

/** Turns a command's result into a JSON response with a matching status. */
export function respond(result: CommandResult): NextResponse {
  return result.ok ? NextResponse.json({ ok: true }) : NextResponse.json({ error: result.message, code: result.code }, { status: STATUS[result.code] });
}
