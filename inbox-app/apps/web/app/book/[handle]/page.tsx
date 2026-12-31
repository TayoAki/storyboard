import { durationLabel } from "@app/core";
import { findPublicPage, getDb } from "@app/db";
import Link from "next/link";
import { notFound } from "next/navigation";
import styles from "@/components/booking/booking.module.css";
import { GuestFrame } from "@/components/booking/GuestFrame";
import { EmptyState, Stack } from "@/components/ui";

export const dynamic = "force-dynamic";
export const metadata = { title: "Book a time" };

/** Signed out: what can be booked with someone. */
export default async function PublicBookingPage({ params }: { params: Promise<{ handle: string }> }) {
  const found = await findPublicPage(getDb(), (await params).handle);
  if (!found) notFound();
  return (
    <GuestFrame title={`Book a time with ${found.page.hostName}`} intro={found.page.intro}>
      {found.types.length === 0 ? <EmptyState icon="calendar" title="Nothing can be booked right now" description="Please look again later." /> : (
        <Stack gap={3}>
          {found.types.map((type) => (
            <Link key={type.slug} href={`/book/${found.page.handle}/${type.slug}`} className={styles.type}>
              <strong>{type.name}</strong> <span className="ui-muted">{durationLabel(type.minutes)}</span>
              {type.description && <div className="ui-muted" style={{ whiteSpace: "pre-line", overflowWrap: "anywhere" }}>{type.description}</div>}
            </Link>
          ))}
        </Stack>
      )}
    </GuestFrame>
  );
}
