import { redirect } from "next/navigation";

export default async function OldProjectPage({ params }: { params: Promise<{ id: string }> }) {
  redirect(`/projects/${(await params).id}`);
}
