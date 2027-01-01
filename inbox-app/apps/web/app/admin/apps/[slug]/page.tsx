import { AppsError, appsFromEnv, getApp, getDb } from "@app/db";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AdminHeader } from "@/components/admin/AdminHeader";
import { requireOperator } from "@/components/admin/server";
import { SetupForm } from "@/components/apps/SetupForm";
import { Alert, Card, Stack } from "@/components/ui";

export const dynamic = "force-dynamic";
export const metadata = { title: "Set up an app · Admin" };

export default async function AdminAppPage({ params }: { params: Promise<{ slug: string }> }) {
  await requireOperator();
  const app = await getApp(getDb(), (await params).slug);
  if (!app) notFound();
  const client = appsFromEnv();
  const wanted = client ? await client.setupFields(app.slug).catch((error) => (error instanceof AppsError ? error.message : "Composio could not be reached.")) : "COMPOSIO_API_KEY is not set.";
  return (
    <>
      <AdminHeader title={<><Link href="/admin/apps">Apps</Link>: {app.name}</>} description={app.description} />
      <Stack gap={4}>
        {app.own && <Alert tone="good" title="Set up with your own registration">Saving again replaces it for new sign-ins. People who are connected stay connected.</Alert>}
        {app.managed && !app.own && <Alert tone="info" title="This already works">People sign in through Composio’s registered app and see its name. With your own registration they see yours.</Alert>}
        {typeof wanted === "string" ? <Alert tone="bad" title="What it needs could not be looked up">{wanted}</Alert> : !wanted ? <Alert tone="info" title="Nothing to set up">This app has no sign-in that needs a registration.</Alert> : (
          <Card title={`Your app at ${app.name}`} description="Register an app in the service’s developer settings, give it the redirect address shown here, and copy its details. They go to Composio, which keeps them. Nothing is stored here.">
            <SetupForm slug={app.slug} name={app.name} fields={wanted.fields} />
          </Card>
        )}
      </Stack>
    </>
  );
}
