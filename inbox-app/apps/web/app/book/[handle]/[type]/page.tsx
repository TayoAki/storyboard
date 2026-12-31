import { durationLabel } from "@app/core";
import { findPublicType, getDb } from "@app/db";
import Link from "next/link";
import { notFound } from "next/navigation";
import { BookForm } from "@/components/booking/Guest";
import { GuestFrame } from "@/components/booking/GuestFrame";
import { zoneList } from "@/components/calendar/load";

export const dynamic = "force-dynamic";
export const metadata = { title: "Pick a time" };

/** Signed out: pick a free time and book it. The times are fetched by the page, so they are counted against the limits. */
export default async function PublicTypePage({ params }: { params: Promise<{ handle: string; type: string }> }) {
  const { handle, type: slug } = await params;
  const found = await findPublicType(getDb(), handle, slug);
  if (!found) notFound();
  const { type, page, hostZone } = found;
  return (
    <GuestFrame eyebrow={`${page.hostName} · ${durationLabel(type.minutes)}${type.location ? ` · ${type.location}` : ""}`} title={type.name} intro={type.description}>
      <BookForm handle={handle} slug={slug} minutes={type.minutes} hostZone={hostZone} zones={zoneList(hostZone)} />
      <p style={{ marginTop: "var(--s-5)" }}><Link href={`/book/${handle}`}>Other things to book</Link></p>
    </GuestFrame>
  );
}
