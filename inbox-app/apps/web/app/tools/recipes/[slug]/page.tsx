import Link from "next/link";
import { notFound } from "next/navigation";
import { eventLabel } from "@app/core";
import { recipeBySlug, recipeStart, RECIPE_KIND } from "@/components/tools/recipes";
import { Alert, Badge, Card, LinkButton, PageHeader, Row, SimpleTable, Stack } from "@/components/ui";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";
export const metadata = { title: "Tool recipe · Inbox app" };

export default async function RecipePage({ params }: { params: Promise<{ slug: string }> }) {
  if (!(await currentAccount())) return null;
  const recipe = recipeBySlug((await params).slug);
  if (!recipe) notFound();
  const start = recipeStart(recipe);
  return (
    <>
      <PageHeader eyebrow={<Link href="/tools/recipes">Recipes</Link>} title={recipe.title} description={recipe.summary} actions={<><Badge>{RECIPE_KIND[recipe.kind]}</Badge><LinkButton variant="primary" iconEnd="arrow-right" href={start.href}>{start.label}</LinkButton></>} />
      <Stack gap={5}>
        <Card title="What you need">{recipe.needs}</Card>
        {recipe.values && <Card flush title="Where the values come from"><SimpleTable caption="Values" columns={[{ header: "Field" }, { header: "Comes from" }]} rows={recipe.values.map((value) => ({ key: value.field, cells: [value.field, value.from] }))} /></Card>}
        {recipe.events && <Card title="Events to choose"><Row gap={2}>{recipe.events.map((event) => <Badge key={event} tone="info">{eventLabel(event)}</Badge>)}</Row></Card>}
        <Card title="How to do it"><ol style={{ margin: 0, paddingLeft: "var(--s-5)", display: "grid", gap: "var(--s-2)" }}>{recipe.steps.map((step) => <li key={step}>{step}</li>)}</ol></Card>
        <Alert tone="info" title="Good to know">{recipe.care}</Alert>
      </Stack>
    </>
  );
}
