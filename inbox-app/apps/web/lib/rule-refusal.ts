import { isRuleRefused } from "@app/db";
import { NextResponse } from "next/server";

/**
 * Wraps a route that changes rules, or when they run. A change the team does
 * not allow this person (a locked rule, a rule that sends by itself) is refused
 * by the database layer; this turns that into a 403 with its plain words.
 */
export const ruleChange = <Args extends unknown[]>(handler: (...args: Args) => Promise<Response>) => async (...args: Args): Promise<Response> => {
  try {
    return await handler(...args);
  } catch (error) {
    if (isRuleRefused(error)) return NextResponse.json({ error: error.message }, { status: 403 });
    throw error;
  }
};
