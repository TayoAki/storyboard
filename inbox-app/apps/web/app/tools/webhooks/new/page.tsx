import { extraPorts } from "@app/core";
import { canEncrypt } from "@app/db";
import { text } from "@/components/tools/FilterLinks";
import { recipeBySlug } from "@/components/tools/recipes";
import { WebhookForm } from "@/components/tools/WebhookForm";
import { RoleNote } from "@/components/tools/RoleNote";
import { Alert, PageHeader, Stack } from "@/components/ui";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";
export const metadata = { title: "New webhook · Inbox app" };

export default async function NewWebhookPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  if (!(await currentAccount())) return null;
  const recipe = recipeBySlug(text((await searchParams).recipe));
  const ready = canEncrypt();
  return (
    <>
      <PageHeader eyebrow="Webhooks" title="Make a webhook" description="Give the address of your program and choose what it should hear about." />
      <RoleNote need="mailbox" />
      <Stack gap={5}>
        {!ready && <Alert tone="bad" title="Webhooks cannot be saved on this server yet">Every message is signed with a key that must be stored encrypted, and the server has no key for that. Whoever runs it needs to set APP_ENCRYPTION_KEY for the web app and the worker.</Alert>}
        <WebhookForm ports={extraPorts(process.env.OUTBOUND_PORTS)} disabled={!ready} suggested={recipe?.events ? { name: recipe.title.slice(0, 60), events: recipe.events } : undefined} />
      </Stack>
    </>
  );
}
