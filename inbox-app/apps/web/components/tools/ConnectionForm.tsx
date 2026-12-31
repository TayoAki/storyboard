"use client";

import { checkOutboundUrl } from "@app/core";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button, Card, Field, FormActions, Input, LinkButton, Stack, useApi } from "@/components/ui";

/** Connect a tool server by its address. The server checks the address again, and what it points to when it is called. */
export function ConnectionForm({ canKeepSecrets, ports }: { canKeepSecrets: boolean; ports: number[] }) {
  const api = useApi();
  const router = useRouter();
  const [name, setName] = useState("");
  const [url, setUrl] = useState("");
  const [secret, setSecret] = useState("");
  const [tried, setTried] = useState(false);
  const address = checkOutboundUrl(url, { ports });
  return (
    <form
      onSubmit={async (event) => {
        event.preventDefault();
        setTried(true);
        if (!name.trim() || !address.ok) return;
        const result = await api.run<{ id: string }>("/api/tools/connections", { body: { name, url, ...(secret ? { secret } : {}) } });
        if (result.ok) router.push(`/tools/connections/${result.data.id}`);
      }}
    >
      <Card>
        <Stack gap={5}>
          <Field label="Name" hint="Your own name for it, such as “Team board”." error={tried && !name.trim() ? "Give it a name." : undefined}>
            <Input value={name} maxLength={60} onChange={(event) => setName(event.target.value)} />
          </Field>
          <Field label="Address" hint="From the tool’s own instructions for the Model Context Protocol (MCP). It starts with https:// and is a public address." error={tried && !address.ok ? address.error : undefined}>
            <Input type="url" inputMode="url" autoComplete="off" spellCheck={false} placeholder="https://tools.example.com/mcp" value={url} onChange={(event) => setUrl(event.target.value)} />
          </Field>
          <Field label="Key" optional hint={canKeepSecrets ? "If the server wants one. It is stored encrypted, sent only to this address, and never shown again. Signing in on another page (OAuth) is not supported." : "This server has no encryption key (APP_ENCRYPTION_KEY), so only servers that need no key can be connected."}>
            <Input type="password" autoComplete="off" spellCheck={false} disabled={!canKeepSecrets} value={secret} onChange={(event) => setSecret(event.target.value)} />
          </Field>
          <FormActions error={api.error}>
            <Button type="submit" variant="primary" loading={api.busy}>Connect</Button>
            <LinkButton href="/tools/connections">Cancel</LinkButton>
          </FormActions>
        </Stack>
      </Card>
    </form>
  );
}
