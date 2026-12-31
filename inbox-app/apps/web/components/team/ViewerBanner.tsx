import { Banner, LinkButton } from "@/components/ui";

/** Above every screen for someone who may only look, so buttons that will be refused are no surprise. Nothing for everyone else. */
export function ViewerBanner({ role }: { role: string | undefined }) {
  if (role !== "viewer") return null;
  return <Banner title="You are a viewer in this mailbox" actions={<LinkButton size="sm" href="/team/roles">What roles may do</LinkButton>} style={{ marginBottom: "var(--s-4)" }}>You can look at everything. Changes are refused.</Banner>;
}
