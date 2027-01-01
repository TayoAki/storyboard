"use client";

import { VOICE_EXAMPLES } from "@app/core";
import { Dialog, Grid } from "@/components/ui";

const WHERE = { anywhere: "On every screen", mail: "With an email open or highlighted", writing: "With your text open", round: "While your inbox is read to you" } as const;
export function Examples() {
  return (
    <Grid min={220} gap={5}>
      {VOICE_EXAMPLES.map((group) => (
        <section key={group.title} className="voice-examples">
          <h3>{group.title}</h3>
          <p className="ui-muted">{WHERE[group.where]}</p>
          <ul>{group.say.map((example) => <li key={example}>“{example}”</li>)}</ul>
        </section>
      ))}
    </Grid>
  );
}
export const ExamplesDialog = ({ open, onClose }: { open: boolean; onClose: () => void }) => (
  <Dialog open={open} onClose={onClose} title="What you can say" description="In your own words is fine too: what is not in this list goes to the assistant.">
    <Examples />
  </Dialog>
);
