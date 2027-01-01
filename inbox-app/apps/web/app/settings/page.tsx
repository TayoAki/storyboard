import { autoModeRules, autoModeSends, countAccountData, getAccountSettings, getDb, getOnboarding, SETTINGS_LIMITS, tokensUsedToday } from "@app/db";
import { HelpLink } from "@/components/help/HelpLink";
import { AboutPanel } from "@/components/settings/AboutPanel";
import { AccountPanel } from "@/components/settings/AccountPanel";
import { AllPages } from "@/components/settings/AllPages";
import { AutoModePanel } from "@/components/settings/AutoModePanel";
import { AutomationPanel } from "@/components/settings/AutomationPanel";
import { MailboxPanel } from "@/components/settings/MailboxPanel";
import { ModelPanel } from "@/components/settings/ModelPanel";
import { PrivacyPanel } from "@/components/settings/PrivacyPanel";
import { SettingsTabs } from "@/components/settings/SettingsTabs";
import type { DeploymentView, SettingsView } from "@/components/settings/shared";
import { PageHeader, Stack } from "@/components/ui";
import { currentAccount } from "@/lib/account";
import { devPagesEnabled, NAV, visibleNav } from "@/lib/nav";
import webPackage from "../../package.json";

export const dynamic = "force-dynamic";

/** The same fallbacks the worker applies (packages/ai aiConfigFromEnv and apps/worker/src/index.ts). */
function deploymentView(env: Record<string, string | undefined>): DeploymentView {
  const classifyModel = env.CLASSIFY_MODEL ?? "openai/gpt-4o-mini";
  let host = "openrouter.ai";
  try {
    host = new URL(env.LLM_BASE_URL ?? "https://openrouter.ai/api/v1").host;
  } catch {
    host = env.LLM_BASE_URL ?? host;
  }
  return {
    classifyModel,
    draftModel: env.DRAFT_MODEL ?? classifyModel,
    confidenceThreshold: Number(env.CONFIDENCE_THRESHOLD ?? 0.7),
    modelGatewayHost: host,
    modelKeyConfigured: Boolean(env.LLM_API_KEY),
    composioKeyConfigured: Boolean(env.COMPOSIO_API_KEY),
  };
}

function timezones(current: string): string[] {
  const zones = new Set<string>(["UTC", ...Intl.supportedValuesOf("timeZone"), current]);
  return [...zones].sort((a, b) => (a === "UTC" ? -1 : b === "UTC" ? 1 : a.localeCompare(b)));
}

export default async function SettingsPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const account = await currentAccount();
  if (!account) return null;
  const db = getDb();
  const { tab } = await searchParams;

  const saved = await getAccountSettings(db, account.id);
  const [tokensToday, counts, onboarding, migrations, accountRow] = await Promise.all([
    tokensUsedToday(db, account.id, saved.timezone),
    countAccountData(db, account.id),
    getOnboarding(db, account.id),
    db.query<{ name: string }>("select name from schema_migrations order by name"),
    db.query<{ created_at: Date }>("select created_at from mail_accounts where id = $1", [account.id]),
  ]);

  const [autoRules, autoSent] = await Promise.all([autoModeRules(db, account.id), autoModeSends(db, account.id)]);
  const auto = { rules: autoRules.map((rule) => ({ id: rule.id, name: rule.name, maySend: rule.may_send })), sentToday: autoSent };

  const settings: SettingsView = {
    displayName: saved.displayName, timezone: saved.timezone, confidenceThreshold: saved.confidenceThreshold,
    classifyModel: saved.classifyModel, draftModel: saved.draftModel, dailyTokenBudget: saved.dailyTokenBudget,
    autoMode: saved.autoMode, autoModeConfidence: saved.autoModeConfidence, autoModeDailyCap: saved.autoModeDailyCap,
  };
  const deployment = deploymentView(process.env);
  const mailbox = { email: account.email, provider: account.provider, status: account.status };
  // Remounts a form when its saved values change, so it shows what the server now holds.
  const version = saved.updatedAt?.toISOString() ?? "defaults";

  return (
    <>
      <PageHeader title="Settings" description="Your account, how much the app may do on its own, and your data." actions={<HelpLink article="settings" />} />
      <SettingsTabs
        initial={tab ?? "account"}
        panels={[
          {
            id: "account", label: "Account",
            content: (
              <AccountPanel
                key={version}
                account={{ ...mailbox, createdAt: (accountRow[0]?.created_at ?? new Date()).toISOString() }}
                settings={settings}
                timezones={timezones(saved.timezone)}
                onboarding={{ finished: Boolean(onboarding.completedAt), skipped: Boolean(onboarding.skippedAt), step: onboarding.step }}
              />
            ),
          },
          { id: "automation", label: "Automation", content: (
              <Stack key={version} gap={5}>
                <AutoModePanel settings={settings} limits={SETTINGS_LIMITS} auto={auto} />
                <AutomationPanel settings={settings} limits={SETTINGS_LIMITS} deployment={deployment} tokensToday={tokensToday} />
              </Stack>
            ) },
          { id: "model", label: "AI model", content: <ModelPanel key={version} settings={settings} deployment={deployment} /> },
          { id: "mailbox", label: "Mailbox connection", content: <MailboxPanel account={mailbox} deployment={deployment} sandboxMessages={counts.find((entry) => entry.table === "sandbox_messages")?.rows ?? 0} /> },
          { id: "privacy", label: "Data and privacy", content: <PrivacyPanel counts={counts.map(({ table, rows }) => ({ table, rows }))} provider={account.provider} /> },
          { id: "pages", label: "All pages", content: <AllPages nav={visibleNav(NAV, { devPages: devPagesEnabled(), sandboxAccount: account.provider === "sandbox" })} /> },
          {
            id: "about", label: "About",
            content: (
              <AboutPanel
                about={{
                  version: webPackage.version,
                  node: process.version,
                  migrations: migrations.length,
                  latestMigration: migrations.at(-1)?.name.replace(/\.sql$/, "") ?? null,
                  environment: process.env.NODE_ENV === "production" ? "Production" : "Development",
                }}
              />
            ),
          },
        ]}
      />
    </>
  );
}
