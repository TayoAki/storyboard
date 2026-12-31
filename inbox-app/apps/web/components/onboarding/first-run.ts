import { getDb, getOnboarding, needsOnboarding, type OnboardingStep } from "@app/db";
import { currentAccount } from "@/lib/account";

export type FirstRunState = { needed: boolean; step: OnboardingStep };

/**
 * Server-side: should the current account be guided to setup? True when setup
 * was neither finished nor skipped and the account has no rules. Never throws,
 * so it is safe to call from the root layout.
 */
export async function firstRunState(): Promise<FirstRunState> {
  try {
    const account = await currentAccount();
    if (!account) return { needed: false, step: "welcome" };
    const db = getDb();
    if (!(await needsOnboarding(db, account.id))) return { needed: false, step: "welcome" };
    return { needed: true, step: (await getOnboarding(db, account.id)).step };
  } catch {
    return { needed: false, step: "welcome" };
  }
}
