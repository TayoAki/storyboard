"use client";

import { useState } from "react";
import { Card, EmptyState, Grow, LinkButton, Row, Stack, Switch, useApi, useToast } from "@/components/ui";

export function RuleSwitches({ channelId, url = `/api/channels/${channelId}/rules`, title = "Rules that notify you here", rules }: { channelId: string; url?: string; title?: string; rules: { id: string; name: string; enabled: boolean; uses: boolean }[] }) {
  const api = useApi();
  const toast = useToast();
  /** The switch just pressed, shown as pressed until the server has answered. */
  const [pressed, setPressed] = useState<{ id: string; on: boolean } | null>(null);
  if (pressed && rules.some((rule) => rule.id === pressed.id && rule.uses === pressed.on)) setPressed(null); // the server has caught up
  return (
    <Card title={title} description="A message with the sender, the subject and why the rule matched. Never the text of the email.">
      {rules.length === 0 ? (
        <EmptyState compact icon="filter" title="No rules yet" action={<LinkButton size="sm" href="/rules/new">New rule</LinkButton>} />
      ) : (
        <Stack gap={3}>
          {rules.map((rule) => (
            <Row key={rule.id} gap={3}>
              <Grow style={{ flexBasis: 200 }}>
                <Switch
                  label={rule.name} hint={rule.enabled ? undefined : "This rule is switched off"} checked={pressed?.id === rule.id ? pressed.on : rule.uses} disabled={api.busy}
                  onChange={async (event) => {
                    const on = event.target.checked;
                    setPressed({ id: rule.id, on });
                    const result = await api.run(url, { method: "PUT", body: { ruleId: rule.id, on } });
                    if (result.ok) toast.success(on ? `“${rule.name}” will notify you here` : `“${rule.name}” no longer notifies you here`);
                    else {
                      setPressed(null);
                      toast.error("Could not change the rule", result.error);
                    }
                  }}
                />
              </Grow>
            </Row>
          ))}
        </Stack>
      )}
    </Card>
  );
}
