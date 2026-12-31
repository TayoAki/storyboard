"use client";

import { useRef, useState, type FormEvent } from "react";
import { Button, Card, DateTime, EmptyState, Field, Grow, Input, Row, Stack, Table, useApi, useToast, type Column } from "@/components/ui";

type Domain = { domain: string; createdAt: string; senders: number };
type Trusted = { id: string; email: string; source: string; createdAt: string };

/** One box and a button, above a list. */
function AddForm({ label, hint, name, placeholder, button, onAdd }: { label: string; hint: string; name: string; placeholder: string; button: string; onAdd: (value: string) => Promise<string | null> }) {
  const form = useRef<HTMLFormElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <form ref={form} noValidate onSubmit={async (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      setBusy(true);
      const problem = await onAdd(String(new FormData(event.currentTarget).get(name) ?? ""));
      setBusy(false);
      setError(problem);
      if (!problem) form.current?.reset();
    }}>
      <Row align="end" gap={3}>
        <Grow style={{ flexBasis: 240 }}><Field label={label} error={error}><Input name={name} placeholder={placeholder} autoCapitalize="none" spellCheck={false} /></Field></Grow>
        <Button type="submit" loading={busy}>{button}</Button>
      </Row>
      <p className="ui-muted" style={{ margin: "var(--s-2) 0 0" }}>{hint}</p>
    </form>
  );
}

export function BlockedDomains({ domains, mayChange }: { domains: Domain[]; mayChange: boolean }) {
  const api = useApi();
  const toast = useToast();
  const columns: Column<Domain>[] = [
    { key: "domain", header: "Domain", sortable: true, cell: (row) => <strong style={{ overflowWrap: "anywhere" }}>{row.domain}</strong> },
    { key: "senders", header: "Senders seen", align: "right", sortable: true },
    { key: "createdAt", header: "Blocked on", sortable: true, nowrap: true, cell: (row) => <DateTime value={row.createdAt} dateOnly /> },
  ];
  return (
    <Card title="Blocked domains" description="New mail from anyone at these domains is labelled “Blocked domain” and archived. It is never deleted, and each email can be undone on Activity.">
      <Stack gap={4}>
        {mayChange && <AddForm label="Block a domain" hint="Addresses at subdomains, such as mail.shop.example, are not covered; add them too." name="domain" placeholder="shop.example" button="Block" onAdd={async (domain) => {
          const result = await api.run<{ domain: string; added: boolean }>("/api/security/domains", { body: { domain } });
          if (result.ok) toast.success(result.data.added ? `${result.data.domain} is blocked` : `${result.data.domain} was on the list already`);
          return result.error;
        }} />}
        {domains.length === 0 ? <EmptyState compact icon="shield" title="No domain is blocked" /> : (
          <Table caption="Blocked domains" columns={columns} rows={domains} rowKey={(row) => row.domain} rowActions={mayChange ? (row) => (
            <Button size="sm" onClick={async () => {
              const result = await api.run("/api/security/domains", { method: "DELETE", body: { domain: row.domain } });
              if (result.ok) toast.success(`${row.domain} is no longer blocked`, "Mail that was archived stays where it is.");
              else toast.error("Nothing was changed", result.error);
            }}>Unblock</Button>
          ) : undefined} />
        )}
      </Stack>
    </Card>
  );
}

export function TrustedSenders({ trusted, mayChange }: { trusted: Trusted[]; mayChange: boolean }) {
  const api = useApi();
  const toast = useToast();
  const columns: Column<Trusted>[] = [
    { key: "email", header: "Address", sortable: true, cell: (row) => <strong style={{ overflowWrap: "anywhere" }}>{row.email}</strong> },
    { key: "source", header: "Why it is here", cell: (row) => (row.source === "added" ? "Added by hand" : "You said it was not cold email") },
    { key: "createdAt", header: "Since", sortable: true, nowrap: true, cell: (row) => <DateTime value={row.createdAt} dateOnly /> },
  ];
  return (
    <Card title="Trusted senders" description="The cold email filter leaves these addresses alone, and a blocked domain does not apply to them. Your other rules still do.">
      <Stack gap={4}>
        {mayChange && <AddForm label="Trust an address" hint="One full address. A message that only claims to be from it is still possible, so trust does not let a rule send anything." name="email" placeholder="name@company.example" button="Trust" onAdd={async (email) => {
          const result = await api.run<{ added: boolean }>("/api/security/trusted", { body: { email } });
          if (result.ok) toast.success(result.data.added ? "Added to your trusted senders" : "That address was on the list already");
          return result.error;
        }} />}
        {trusted.length === 0 ? <EmptyState compact icon="user" title="No trusted senders yet" /> : (
          <Table caption="Trusted senders" columns={columns} rows={trusted} rowKey={(row) => row.id} rowActions={mayChange ? (row) => (
            <Button size="sm" onClick={async () => {
              const result = await api.run("/api/security/trusted", { method: "DELETE", body: { id: row.id } });
              if (result.ok) toast.success("Taken off the list");
              else toast.error("Nothing was changed", result.error);
            }}>Remove</Button>
          ) : undefined} />
        )}
      </Stack>
    </Card>
  );
}
