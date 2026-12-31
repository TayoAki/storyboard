import { getAccountSettings, getDb, SETTINGS_LIMITS, tokensUsedToday } from "@app/db";
import { suiteCases } from "@app/evals/dataset";
import { SUITE_INFO, SUITES } from "@app/evals/view";
import { notFound } from "next/navigation";
import { NewRunForm } from "@/components/evals/NewRunForm";
import { PageHeader } from "@/components/ui";
import { currentAccount } from "@/lib/account";
import { devPagesEnabled } from "@/lib/nav";

export const dynamic = "force-dynamic";
export const metadata = { title: "New evaluation · Inbox app" };

export default async function NewEvalPage() {
  if (!devPagesEnabled()) notFound();
  const account = await currentAccount();
  if (!account) return null;
  const db = getDb();
  const settings = await getAccountSettings(db, account.id);
  return (
    <>
      <PageHeader title="New evaluation" description="Choose what to measure. You see the cost before anything is sent to a model." />
      <NewRunForm
        suites={SUITES.map((suite) => ({ value: suite, label: SUITE_INFO[suite].label, hint: SUITE_INFO[suite].description, cases: suiteCases(suite).length }))}
        defaultModel={settings.classifyModel ?? process.env.CLASSIFY_MODEL ?? "openai/gpt-4o-mini"}
        defaultThreshold={settings.confidenceThreshold}
        limits={SETTINGS_LIMITS.confidenceThreshold}
        budget={{ limit: settings.dailyTokenBudget, used: await tokensUsedToday(db, account.id, settings.timezone) }}
      />
    </>
  );
}
