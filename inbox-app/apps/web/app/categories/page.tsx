import { categoryOverview, ensureCategories, getCategorySettings, getDb, listCategoryRuns } from "@app/db";
import { HelpLink } from "@/components/help/HelpLink";
import { AutoRefresh } from "@/components/Buttons";
import { CategoryList } from "@/components/categories/CategoryList";
import { SortPanel } from "@/components/categories/SortPanel";
import { isLive, percent, plural } from "@/components/categories/text";
import { Alert, Grid, LinkButton, PageHeader, Stack, StatCard } from "@/components/ui";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";

export default async function CategoriesPage() {
  const account = await currentAccount();
  if (!account) return null;
  const db = getDb();
  await ensureCategories(db, account.id);
  const [overview, settings, runs] = await Promise.all([categoryOverview(db, account.id), getCategorySettings(db, account.id), listCategoryRuns(db, account.id, 3)]);
  const { categories, uncategorised, recentTotal, openSuggestions } = overview;
  const sorted = categories.reduce((sum, category) => sum + category.senders, 0);

  return (
    <>
      {runs.some((run) => isLive(run.status)) && <AutoRefresh />}
      <PageHeader
        title="Categories"
        description="Sort the people and companies who write to you. Rules can then act on a whole category."
        actions={<><HelpLink article="sender-categories" /><LinkButton href="/categories/history">History</LinkButton><LinkButton href="/senders">Senders</LinkButton></>}
      />
      <Stack gap={5}>
        {openSuggestions > 0 && (
          <Alert tone="info" title={`${plural(openSuggestions, "suggestion")} to look at`} actions={<LinkButton size="sm" href="/categories/suggestions">Review</LinkButton>}>
            The AI was not sure enough about these senders to decide.
          </Alert>
        )}
        <Grid min={180}>
          <StatCard label="Sorted senders" value={sorted.toLocaleString("en")} hint={`in ${plural(categories.length, "category", "categories")}`} />
          <StatCard label="Without a category" value={uncategorised.senders.toLocaleString("en")} hint={`${percent(uncategorised.recent, recentTotal)} of mail in the last 30 days`} />
        </Grid>
        <CategoryList categories={categories} recentTotal={recentTotal} />
        <SortPanel key={String(settings.autoNew)} uncategorised={uncategorised.senders} autoNew={settings.autoNew} runs={runs} />
      </Stack>
    </>
  );
}
