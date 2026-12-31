import { getDb, operatorFor, type Operator } from "@app/db";
import { notFound } from "next/navigation";
import { currentSession } from "@/lib/account";

/**
 * The second check, behind proxy.ts. Every admin page starts with
 * `await requireOperator()` and every admin route goes through `asOperator()`;
 * apps/web/test/admin-access.test.ts reads the files and fails when one does not.
 */
export const currentOperator = async (): Promise<Operator | null> => operatorFor(getDb(), await currentSession());

/** The operator, or the "no such page" screen. */
export async function requireOperator(): Promise<Operator> {
  return (await currentOperator()) ?? notFound();
}
/** One value of a search parameter, cut to a sane length. */
export const one = (value: string | string[] | undefined): string => ((Array.isArray(value) ? value[0] : value) ?? "").slice(0, 200);
export const pageOf = (value: string | string[] | undefined): number => Math.max(1, Math.min(100_000, Math.floor(Number(one(value))) || 1));
export type Search = Promise<Record<string, string | string[] | undefined>>;
export const PERIODS = [7, 30, 90] as const;
export const daysOf = (value: string | string[] | undefined): number => PERIODS.find((days) => String(days) === one(value)) ?? 30;
