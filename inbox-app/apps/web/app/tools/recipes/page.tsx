import Link from "next/link";
import { RECIPE_KIND, RECIPES, type Recipe } from "@/components/tools/recipes";
import { ToolsNav } from "@/components/tools/ToolsNav";
import { Card, Grid, PageHeader, Section, Stack } from "@/components/ui";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";
export const metadata = { title: "Tool recipes · Inbox app" };

export default async function RecipesPage() {
  if (!(await currentAccount())) return null;
  return (
    <>
      <PageHeader title="Recipes" description="Worked examples. A recipe fills in a form for you; it does not connect or send anything by itself." />
      <ToolsNav />
      <Stack gap={6}>
        {(Object.keys(RECIPE_KIND) as Recipe["kind"][]).map((kind) => (
          <Section key={kind} title={RECIPE_KIND[kind]}>
            <Grid min={260}>
              {RECIPES.filter((recipe) => recipe.kind === kind).map((recipe) => <Card key={recipe.slug} fill title={<Link href={`/tools/recipes/${recipe.slug}`}>{recipe.title}</Link>}>{recipe.summary}</Card>)}
            </Grid>
          </Section>
        ))}
      </Stack>
    </>
  );
}
