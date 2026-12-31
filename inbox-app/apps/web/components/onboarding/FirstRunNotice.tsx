"use client";

import { usePathname } from "next/navigation";
import { Alert, LinkButton } from "@/components/ui";

export function FirstRunNotice({ started }: { started: boolean }) {
  const path = usePathname();
  if (path.startsWith("/onboarding")) return null;
  return (
    <Alert
      tone="info"
      title={started ? "Finish setting up" : "Welcome. Nothing is set up yet"}
      style={{ marginBottom: "var(--s-5)" }}
      actions={
        <LinkButton href="/onboarding" variant="primary" size="sm" iconEnd="arrow-right">
          {started ? "Continue setup" : "Start setup"}
        </LinkButton>
      }
    >
      You have no rules, so the app is not doing anything with your email. The guided setup takes about three minutes: pick starter rules and watch one work on a test
      email.
    </Alert>
  );
}
