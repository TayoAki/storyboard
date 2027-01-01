"use client";

import { SETUP_CATEGORIES, suggestedFor, type CategoryChoice } from "@app/core";
import { useState } from "react";
import { Alert, Icon, IconButton, Select, Tooltip, useApi, type IconName } from "@/components/ui";
import { InboxPreview } from "./InboxPreview";
import { Continue, Ring, Split, type Heading } from "./Frame";

export type Choices = Record<string, CategoryChoice>;
const OPTIONS = [{ value: "label", label: "Label" }, { value: "archive", label: "Label & archive" }, { value: "none", label: "Do nothing" }];

/** One category: what it is, and what happens to its emails. */
function Category({ name, help, icon, hue, canArchive = true, tip, value, onChange, onPoint }: {
  name: string; help: string; icon: IconName; hue: Parameters<typeof Ring>[0]["hue"]; canArchive?: boolean;
  /** Put the explanation behind a question mark instead of under the name. */
  tip?: boolean;
  value: CategoryChoice; onChange: (choice: CategoryChoice) => void; onPoint?: (on: boolean) => void;
}) {
  return (
    <li className="ob-card" data-off={value === "none" || undefined} onPointerEnter={() => onPoint?.(true)} onPointerLeave={() => onPoint?.(false)}>
      <Ring icon={icon} hue={hue} />
      <div>
        <strong>{name}</strong>
        {tip ? <Tooltip content={help}><IconButton icon="help" size="sm" label={`What goes in ${name}`} /></Tooltip> : <span>{help}</span>}
      </div>
      <Select aria-label={`What to do with ${name}`} options={canArchive ? OPTIONS : OPTIONS.filter((option) => option.value !== "archive")} value={value} onChange={(event) => onChange(event.target.value as CategoryChoice)} />
    </li>
  );
}

/** The heart of the setup: how the inbox is to be organised, with an inbox beside it that follows every answer. */
export function CategoriesStep({ heading, role, choices, onChange, onDone }: { heading: Heading; role: string | null; choices: Choices; onChange: (choices: Choices) => void; onDone: () => void }) {
  const api = useApi();
  const [pointed, setPointed] = useState<string | null>(null);
  const suggested = suggestedFor(role);
  const set = (id: string) => (choice: CategoryChoice) => onChange({ ...choices, [id]: choice });
  // Only what is on screen is answered: a category offered for another job is left as it is.
  const shown = [...SETUP_CATEGORIES.map((category) => category.id), ...suggested.map((category) => category.id)];

  async function save() {
    const answers = Object.fromEntries(shown.map((id) => [id, choices[id] ?? "none"]));
    if ((await api.run("/api/onboarding/start", { body: { choices: answers }, refresh: false })).ok) onDone();
  }
  return (
    <Split
      heading={heading} icon="sliders" title="How should your inbox be organised?"
      text="Each kind of email gets a label. Choose which ones may also leave the inbox. You can change all of this later."
      side={<InboxPreview choices={choices} pointed={pointed} />}
    >
      <h2 className="ob-group">The usual ones</h2>
      <ul className="ob-cards">
        {SETUP_CATEGORIES.map((category) => (
          <Category key={category.id} {...category} icon={category.icon as IconName} tip value={choices[category.id] ?? "none"} onChange={set(category.id)} onPoint={(on) => setPointed(on ? category.id : null)} />
        ))}
      </ul>
      {suggested.length > 0 && (
        <>
          <h2 className="ob-group">Suggested for you</h2>
          <ul className="ob-cards">
            {suggested.map((category) => <Category key={category.id} name={category.name} help={category.help} icon="zap" hue="green" value={choices[category.id] ?? "none"} onChange={set(category.id)} />)}
          </ul>
        </>
      )}
      <div className="ob-card ob-own"><Ring icon="edit" hue="purple" /><div><strong>Your own</strong><span>Describe any other kind in plain words later.</span></div></div>
      {api.error && <Alert tone="bad" title="Your choices were not saved">{api.error}</Alert>}
      <p className="ob-calm"><Icon name="undo" size={16} />Archived is not deleted. Everything can be undone.</p>
      <Continue onClick={() => void save()} loading={api.busy} />
    </Split>
  );
}
