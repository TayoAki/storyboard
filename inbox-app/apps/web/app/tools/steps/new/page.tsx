import { getDb, usableTools } from "@app/db";
import { recipeBySlug } from "@/components/tools/recipes";
import { StepForm } from "@/components/tools/StepForm";
import { text } from "@/components/tools/FilterLinks";
import { RoleNote } from "@/components/tools/RoleNote";
import { Card, EmptyState, LinkButton, PageHeader, Stack } from "@/components/ui";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";
export const metadata = { title: "New tool step · Inbox app" };

export default async function NewStepPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const account = await currentAccount();
  if (!account) return null;
  const query = await searchParams;
  const tools = await usableTools(getDb(), account.id, text(query.tool));
  const recipe = recipeBySlug(text(query.recipe));
  const toolId = tools.find((tool) => tool.id === query.tool)?.id;
  return (
    <>
      <PageHeader eyebrow="Steps" title="Make a step" description="Choose a tool and say where each of its values comes from." />
      <RoleNote need="rules" />
      <Stack gap={5}>
        {recipe?.values && <Card title={`From the recipe “${recipe.title}”`}><ul style={{ margin: 0, paddingLeft: "var(--s-5)" }}>{recipe.values.map((value) => <li key={value.field}><strong>{value.field}</strong>: {value.from}</li>)}</ul></Card>}
        {tools.length === 0 ? <EmptyState icon="external" title="Choose what it should do first" description="Open an app, press one of the things it can do, and then “Make a step”." action={<LinkButton variant="primary" href="/apps">Go to apps</LinkButton>} />
          : <StepForm tools={tools} suggested={{ name: recipe?.step ?? "", toolId }} />}
      </Stack>
    </>
  );
}
