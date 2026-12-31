"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { useSensitive } from "@/components/security/useSensitive";
import { Alert, apiRequest, Button, Field, FormActions, Input, LinkButton, Spinner, Stack, useApi, useToast, type ButtonProps } from "@/components/ui";

/** Goes to Stripe. The button stays busy until the other page is there. */
function useStripePage() {
  const sensitive = useSensitive();
  const [leaving, setLeaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Coming back with the browser's Back button shows this page as it was left.
  useEffect(() => {
    const back = () => setLeaving(false);
    window.addEventListener("pageshow", back);
    return () => window.removeEventListener("pageshow", back);
  }, []);
  async function go(url: string, body: unknown) {
    setError(null);
    const result = await sensitive.run<{ url: string }>(url, { body, refresh: false });
    if (!result.ok) return setError(result.cancelled ? null : result.error);
    setLeaving(true);
    window.location.assign(result.data.url);
  }
  return { go, busy: sensitive.busy || leaving, error, dialog: sensitive.dialog };
}

export function BuyForm({ planId, planName }: { planId: string; planName: string }) {
  const stripe = useStripePage();
  return (
    <>
      <form onSubmit={(event: FormEvent<HTMLFormElement>) => { event.preventDefault(); void stripe.go("/api/billing/checkout", { planId, code: String(new FormData(event.currentTarget).get("code") ?? "") }); }}>
        <Stack gap={4}>
          <Field label="Discount code" optional hint="You can also enter it on Stripe’s page."><Input name="code" autoComplete="off" autoCapitalize="characters" spellCheck={false} maxLength={100} style={{ maxWidth: 280 }} /></Field>
          <FormActions error={stripe.error}><Button type="submit" variant="primary" iconEnd="external" loading={stripe.busy}>Buy {planName} at Stripe</Button></FormActions>
        </Stack>
      </form>
      {stripe.dialog}
    </>
  );
}

export function PortalButton({ task, children, ...button }: { task: "payment_method_update" | "customer_update" | null; children: ReactNode } & Pick<ButtonProps, "variant" | "size">) {
  const stripe = useStripePage();
  return (
    <Stack gap={2}>
      <div><Button {...button} iconEnd="external" loading={stripe.busy} onClick={() => void stripe.go("/api/billing/portal", { task })}>{children}</Button></div>
      {stripe.error && <Alert tone="bad">{stripe.error}</Alert>}
      {stripe.dialog}
    </Stack>
  );
}

/** A button for one sensitive change that then shows a screen with the result. */
function ChangeButton({ url, body, done, to, children, ...button }: { url: string; body?: unknown; done: string; to: string; children: ReactNode } & Pick<ButtonProps, "variant" | "size">) {
  const sensitive = useSensitive();
  const router = useRouter();
  const toast = useToast();
  const [error, setError] = useState<string | null>(null);
  return (
    <Stack gap={3}>
      {error && <Alert tone="bad" title="Nothing was changed">{error}</Alert>}
      <div><Button {...button} loading={sensitive.busy} onClick={async () => {
        setError(null);
        const result = await sensitive.run(url, { body });
        if (!result.ok) return setError(result.cancelled ? null : result.error);
        toast.success(done);
        router.push(to);
      }}>{children}</Button></div>
      {sensitive.dialog}
    </Stack>
  );
}
export const ChangePlanButton = ({ planId, at, dueNow, planName, label }: { planId: string; at: string; dueNow: number; planName: string; label: string }) => (
  <ChangeButton variant="primary" url="/api/billing/change" body={{ planId, at, dueNow }} done={`You are on ${planName} now`} to="/billing">{label}</ChangeButton>
);
export const CancelButton = ({ atOnce }: { atOnce: boolean }) => <ChangeButton variant="danger" url="/api/billing/cancel" done={atOnce ? "The plan has ended" : "The plan will not renew"} to="/billing">{atOnce ? "End the plan now" : "Cancel the plan"}</ChangeButton>;
export const ResumeButton = ({ size }: { size?: "sm" }) => <ChangeButton variant="primary" size={size} url="/api/billing/resume" done="The plan goes on" to="/billing">Keep the plan</ChangeButton>;

export function RefreshButton({ children }: { children: ReactNode }) {
  const router = useRouter();
  return <Button icon="refresh" onClick={() => router.refresh()}>{children}</Button>;
}

export function DiscountForm() {
  const api = useApi();
  const toast = useToast();
  return (
    <form onSubmit={async (event) => {
      event.preventDefault();
      const form = event.currentTarget;
      const result = await api.run<{ discount: { name: string } }>("/api/billing/discount", { body: { code: String(new FormData(form).get("code") ?? "") } });
      if (!result.ok) return;
      form.reset();
      toast.success("The discount is on your plan", result.data.discount.name);
    }}>
      <Stack gap={4}>
        <Field label="Discount code" error={api.error}><Input name="code" required autoComplete="off" autoCapitalize="characters" spellCheck={false} maxLength={100} style={{ maxWidth: 280 }} /></Field>
        <FormActions><Button type="submit" variant="primary" loading={api.busy}>Use this code</Button></FormActions>
      </Stack>
    </form>
  );
}

const TRIES = 12;
/** After paying: asks the server to look at Stripe until the plan is there. */
export function WaitForPlan() {
  const router = useRouter();
  const [tries, setTries] = useState(0);
  const [problem, setProblem] = useState<string | null>(null);
  const waiting = tries < TRIES;
  useEffect(() => {
    if (!waiting) return;
    let gone = false;
    const timer = setTimeout(async () => {
      const result = await apiRequest<{ status: string | null }>("/api/billing/refresh");
      if (gone) return;
      setProblem(result.ok ? null : result.error);
      if (result.ok && (result.data.status === "active" || result.data.status === "trialing")) router.refresh();
      else setTries((count) => count + 1);
    }, tries === 0 ? 0 : 2500);
    return () => { gone = true; clearTimeout(timer); };
  }, [tries, waiting, router]);
  if (waiting) return <div role="status" className="ui-row"><Spinner /> Asking Stripe whether the payment went through…</div>;
  return (
    <Alert tone="warn" title="Stripe has not confirmed a payment yet" actions={<><Button size="sm" onClick={() => setTries(0)}>Look again</Button><LinkButton size="sm" href="/billing/plans">See the plans</LinkButton></>}>
      {problem ?? "If you paid, the plan starts by itself as soon as Stripe confirms it, and you can leave this page. If you did not finish, nothing was charged."}
    </Alert>
  );
}
