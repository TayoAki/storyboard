import { getAccountSettings, getBookingPage, getDb, suggestHandle } from "@app/db";
import { headers } from "next/headers";
import { BookingPageForm } from "@/components/booking/HostForms";
import { publicOrigin } from "@/components/booking/origin";
import { BOOKING_LINKS } from "@/components/calendar/links";
import { Alert, Card, LinkButton, PageHeader, SectionNav, Stack } from "@/components/ui";
import { currentAccount } from "@/lib/account";
import { appOriginFromEnv } from "@/lib/auth/policy";

export const dynamic = "force-dynamic";

export default async function PublicPageSettings() {
  const account = await currentAccount();
  if (!account) return null;
  const db = getDb();
  const page = await getBookingPage(db, account.id);
  const { displayName } = await getAccountSettings(db, account.id);
  const initial = page ?? { handle: await suggestHandle(db, account.email), hostName: displayName ?? "", intro: "", enabled: true, guestEmailCap: 40, tellHost: true };
  return (
    <>
      <PageHeader eyebrow="Booking" title="Public page" description="Anyone with the address can open it without signing in." actions={page?.enabled && <LinkButton href={`/book/${page.handle}`} icon="eye">Look at it</LinkButton>} />
      <SectionNav label="Booking" links={BOOKING_LINKS} />
      <Stack gap={5}>
        {process.env.NODE_ENV === "production" && !appOriginFromEnv() && <Alert tone="warn" title="Emails to guests have no links">The server does not know its own address (APP_URL), so guests are asked to reply when they want to change or cancel.</Alert>}
        <Card><BookingPageForm initial={initial} origin={publicOrigin(await headers())} exists={page !== null} /></Card>
        <Alert tone="info" title="What your guests get">An email from your address when they book, move or cancel. It holds the time, the place and links to change it, and nothing that was typed into the form, because anybody can enter anybody’s address there.</Alert>
      </Stack>
    </>
  );
}
