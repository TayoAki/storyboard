"use client";

import { RULE_TEMPLATES, type RuleTemplate } from "@app/core";
import { useMemo, useState } from "react";
import { Badge, Button, EmptyState, FilterBar, Grid, LinkButton, Row, SearchInput, Stack, useApi, useToast } from "@/components/ui";
import { AddTemplateDialog, addTemplate } from "./AddTemplateDialog";
import { TemplateCard } from "./TemplateCard";

const CATEGORIES = ["All", ...new Set(RULE_TEMPLATES.map((template) => template.category))];

function AddButton({ template, added, onConfigure, onAdded }: { template: RuleTemplate; added: boolean; onConfigure: () => void; onAdded: () => void }) {
  const api = useApi();
  const toast = useToast();
  if (added) {
    return (
      <Row gap={2}>
        <Badge tone="good" icon="check">
          Added
        </Badge>
        <LinkButton href="/rules" size="sm" variant="ghost">
          View
        </LinkButton>
      </Row>
    );
  }
  const needsForm = (template.fields ?? []).length > 0;
  return (
    <Button
      size="sm"
      variant={needsForm ? "secondary" : "primary"}
      icon="plus"
      loading={api.busy}
      aria-label={`Add the rule ${template.name}`}
      onClick={async () => {
        if (needsForm) return onConfigure();
        const result = await addTemplate(api, template, {});
        if (result.error) toast.error(`“${template.name}” was not added`, result.error);
        else {
          toast.success(`Rule “${template.name}” added`);
          onAdded();
        }
      }}
    >
      {needsForm ? "Set up and add" : "Add rule"}
    </Button>
  );
}

/**
 * The starter rules. `existingRuleNames` comes from the server; a template
 * counts as added when a rule with its name exists.
 */
export function TemplateGallery({ existingRuleNames, filters = true, showExamples = true }: { existingRuleNames: string[]; filters?: boolean; showExamples?: boolean }) {
  const [category, setCategory] = useState("All");
  const [query, setQuery] = useState("");
  const [configuring, setConfiguring] = useState<RuleTemplate | null>(null);
  // Names added in this visit, so the card flips at once even before the server data reloads.
  const [justAdded, setJustAdded] = useState<string[]>([]);
  const added = useMemo(() => new Set([...existingRuleNames, ...justAdded].map((name) => name.trim().toLowerCase())), [existingRuleNames, justAdded]);

  const visible = RULE_TEMPLATES.filter((template) => {
    if (category !== "All" && template.category !== category) return false;
    const text = `${template.name} ${template.description} ${template.matches} ${template.category}`.toLowerCase();
    return !query.trim() || text.includes(query.trim().toLowerCase());
  });
  const addedCount = RULE_TEMPLATES.filter((template) => added.has(template.name.toLowerCase())).length;

  return (
    <Stack gap={4}>
      {filters && (
        <FilterBar label="Filter templates">
          <SearchInput aria-label="Search templates" placeholder="Search templates" value={query} onChange={setQuery} />
          <Row role="group" aria-label="Category" gap={1}>
            {CATEGORIES.map((name) => (
              <Button key={name} size="sm" variant={category === name ? "primary" : "secondary"} aria-pressed={category === name} onClick={() => setCategory(name)}>
                {name}
              </Button>
            ))}
          </Row>
          <span className="ui-muted" role="status">
            {addedCount} of {RULE_TEMPLATES.length} added
          </span>
        </FilterBar>
      )}
      {visible.length === 0 ? (
        <EmptyState
          icon="search"
          title="No template matches"
          description="Try another word or category."
          action={
            <Button
              onClick={() => {
                setQuery("");
                setCategory("All");
              }}
            >
              Show all templates
            </Button>
          }
        />
      ) : (
        <Grid min={300}>
          {visible.map((template) => (
            <TemplateCard
              key={template.id}
              template={template}
              showExample={showExamples}
              action={
                <AddButton
                  template={template}
                  added={added.has(template.name.toLowerCase())}
                  onConfigure={() => setConfiguring(template)}
                  onAdded={() => setJustAdded((names) => [...names, template.name])}
                />
              }
            />
          ))}
        </Grid>
      )}
      {configuring && <AddTemplateDialog template={configuring} onClose={() => setConfiguring(null)} onAdded={(template) => setJustAdded((names) => [...names, template.name])} />}
    </Stack>
  );
}
