"use client";

import { mailService } from "@app/core";
import { useEffect, useState } from "react";
import { Badge, Button, Card, DateTime, DescriptionList, Field, FormActions, Grid, Input, LinkButton, Row, Select, Stack, useToast } from "@/components/ui";
import type { SettingsView } from "./shared";
import { useSaveSettings } from "./useSaveSettings";

const describeProvider = (provider: string) => {
  const service = mailService(provider);
  return service ? `${service.name} through Composio` : provider === "sandbox" ? "Sandbox (practice mailbox inside this app)" : provider;
};

export function AccountPanel(props: {
  account: { email: string; provider: string; status: string; createdAt: string };
  settings: SettingsView;
  timezones: string[];
  onboarding: { finished: boolean; skipped: boolean; step: string };
}) {
  const { account, onboarding } = props;
  const settings = useSaveSettings();
  const toast = useToast();
  const [name, setName] = useState(props.settings.displayName ?? "");
  const [timezone, setTimezone] = useState(props.settings.timezone);
  // Known only in the browser; reading it during render would not match the server's HTML.
  const [deviceZone, setDeviceZone] = useState<string | null>(null);
  useEffect(() => setDeviceZone(Intl.DateTimeFormat().resolvedOptions().timeZone), []);
  const dirty = name.trim() !== (props.settings.displayName ?? "") || timezone !== props.settings.timezone;
  const issues = settings.issues;

  async function save() {
    if (await settings.save({ displayName: name, timezone })) toast.success("Account settings saved");
  }

  return (
    <Stack gap={5}>
      <Card title="Mailbox">
        <DescriptionList
          items={[
            { term: "Address", detail: account.email },
            { term: "Provider", detail: describeProvider(account.provider) },
            {
              term: "Connection",
              detail:
                account.status === "active" ? (
                  <Badge tone="good" icon="check">
                    Active
                  </Badge>
                ) : (
                  <Badge tone="warn" icon="alert">
                    {account.status}
                  </Badge>
                ),
            },
            { term: "Added", detail: <DateTime value={account.createdAt} dateOnly /> },
            {
              term: "Guided setup",
              detail: (
                <Row gap={2}>
                  {onboarding.finished ? <Badge tone="good">Finished</Badge> : onboarding.skipped ? <Badge>Skipped</Badge> : <Badge tone="info">Not finished</Badge>}
                  <LinkButton href="/onboarding" size="sm" variant="ghost">
                    {onboarding.finished ? "Open again" : "Continue"}
                  </LinkButton>
                </Row>
              ),
            },
          ]}
        />
      </Card>

      <Card title="About you">
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <Stack gap={4}>
            <Grid>
              <Field label="Your name" optional hint="Used to greet you in this app. It is never added to an email." error={issues.displayName}>
                <Input value={name} onChange={(event) => setName(event.target.value)} maxLength={80} autoComplete="name" />
              </Field>
              <Field label="Time zone" hint="Decides when a day starts for the daily token count." error={issues.timezone}>
                <Select value={timezone} onChange={(event) => setTimezone(event.target.value)} options={props.timezones.map((zone) => ({ value: zone, label: zone.replaceAll("_", " ") }))} />
              </Field>
            </Grid>
            {deviceZone && deviceZone !== timezone && props.timezones.includes(deviceZone) && (
              <Row>
                <Button size="sm" variant="ghost" icon="clock" onClick={() => setTimezone(deviceZone)}>
                  Use this device’s time zone ({deviceZone.replaceAll("_", " ")})
                </Button>
              </Row>
            )}
            <FormActions error={settings.error}>
              <Button type="submit" variant="primary" loading={settings.busy} disabled={!dirty}>
                Save
              </Button>
            </FormActions>
          </Stack>
        </form>
      </Card>
    </Stack>
  );
}
