import type { ManagedRule } from "@app/db";
import { Alert, Badge, LinkButton } from "@/components/ui";

const WHAT: Record<ManagedRule["kind"], string> = {
  blocked: "It follows the list of senders you stopped, and changes when that list does.",
  cold: "It is your cold-email filter. What it does, and whether it is on, is chosen on that screen.",
  domains: "It follows your lists of blocked domains and trusted senders, and changes when they do.",
};

export const ManagedBadge = () => <Badge tone="accent" icon="settings">Kept by the app</Badge>;

/** Says that a rule is decided on another screen, and goes there. */
export function ManagedNotice({ managed }: { managed: ManagedRule }) {
  return (
    <Alert tone="info" title="The app keeps this rule for you" actions={<LinkButton size="sm" href={managed.href} iconEnd="arrow-right">Open {managed.screen}</LinkButton>}>
      {WHAT[managed.kind]} It cannot be edited here. Its place in the list still counts, and you can move it like any other rule.
    </Alert>
  );
}
