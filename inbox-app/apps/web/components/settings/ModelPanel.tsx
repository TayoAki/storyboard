"use client";

import { useState } from "react";
import { Alert, Button, Card, DescriptionList, Field, FormActions, Grid, Input, Stack, useToast } from "@/components/ui";
import { NotAppliedYet, type DeploymentView, type SettingsView } from "./shared";
import { useSaveSettings } from "./useSaveSettings";

export function ModelPanel({ settings, deployment }: { settings: SettingsView; deployment: DeploymentView }) {
  const saver = useSaveSettings();
  const toast = useToast();
  const [classify, setClassify] = useState(settings.classifyModel ?? "");
  const [draft, setDraft] = useState(settings.draftModel ?? "");
  const dirty = classify.trim() !== (settings.classifyModel ?? "") || draft.trim() !== (settings.draftModel ?? "");

  async function save() {
    if (await saver.save({ classifyModel: classify, draftModel: draft })) toast.success("Model settings saved");
  }

  return (
    <Stack gap={5}>
      <Alert tone="info" title="Who sees your email">
        <Stack gap={2}>
          <span>
            When no fixed condition decides, the app sends the sender, the subject and up to the first 4,000 characters of the email, together with your rule instructions, to
            the model service at <strong>{deployment.modelGatewayHost}</strong>. That service passes it to the company that runs the model named below. The same happens when
            a rule writes a draft, or reads a lead’s details from an email that is not a standard form notification.
          </span>
          <span>Emails decided by fixed conditions are never sent to a model. Attachments are never sent.</span>
        </Stack>
      </Alert>

      <Card title="The app’s default models" description="Read from the configuration of this deployment.">
        <DescriptionList
          items={[
            { term: "Choosing a rule", detail: <code>{deployment.classifyModel}</code> },
            { term: "Writing drafts", detail: <code>{deployment.draftModel}</code> },
            { term: "Model service", detail: deployment.modelGatewayHost },
            { term: "API key", detail: deployment.modelKeyConfigured ? "Set by whoever runs this app" : "Not seen by the web app (the mail worker may have its own)" },
          ]}
        />
      </Card>

      <Card title="Your preference" description="Leave a field empty to use the app’s default model.">
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <Stack gap={4}>
            <Grid>
              <Field label="Model for choosing a rule" optional hint="A small, fast model is enough." error={saver.issues.classifyModel}>
                <Input
                  value={classify}
                  placeholder={deployment.classifyModel}
                  spellCheck={false}
                  autoCapitalize="none"
                  onChange={(event) => {
                    setClassify(event.target.value);
                    saver.clearIssue("classifyModel");
                  }}
                />
              </Field>
              <Field label="Model for writing drafts" optional hint="A stronger model writes better replies and costs more." error={saver.issues.draftModel}>
                <Input
                  value={draft}
                  placeholder={deployment.draftModel}
                  spellCheck={false}
                  autoCapitalize="none"
                  onChange={(event) => {
                    setDraft(event.target.value);
                    saver.clearIssue("draftModel");
                  }}
                />
              </Field>
            </Grid>
            <NotAppliedYet>
              The mail worker does not read these names yet, so the default models above keep being used. A different model can mean a different company
              sees your email; that will apply as soon as this setting takes effect.
            </NotAppliedYet>
            <FormActions error={saver.error}>
              <Button type="submit" variant="primary" loading={saver.busy} disabled={!dirty}>
                Save
              </Button>
            </FormActions>
          </Stack>
        </form>
      </Card>
    </Stack>
  );
}
