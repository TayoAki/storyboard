"use client";

import { CategoryPicker, type Choice } from "@/components/categories/CategoryPicker";
import { useKept } from "@/components/useKept";
import { Card, Section, Stack } from "@/components/ui";
import { SenderBadges } from "./SenderBadges";
import { SenderButtons } from "./SenderParts";
import type { SenderRow } from "./types";
import { useSenderActions } from "./useSenderActions";

/** The controls on a sender's own page: their category, and what to do with their mail. */
export function SenderPanel({ sender, categories }: { sender: SenderRow; categories: Choice[] }) {
  const actions = useSenderActions();
  const [archive] = useKept<"on" | "off">("senders-archive-old", "on");
  return (
    <Card>
      <Stack gap={4}>
        <Section title="Category"><CategoryPicker sender={sender} categories={categories} /></Section>
        <Section title="What to do">
          <Stack gap={3}>
            <SenderBadges sender={sender} />
            {sender.suggestion && <div className="ui-muted">{sender.suggestion.reasons.join(" · ")}</div>}
            <SenderButtons sender={sender} actions={actions} archiveOld={archive === "on"} />
          </Stack>
        </Section>
      </Stack>
    </Card>
  );
}
