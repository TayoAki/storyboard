"use client";

import type { ThreadScope } from "@app/core";
import { Card, Checkbox, RadioGroup, Stack } from "@/components/ui";
import type { SectionProps } from "./WhenSection";

/** What the rule does with the later emails of a conversation. */
export function ConversationSection({ draft, set }: SectionProps) {
  const ai = draft.instructions.trim().length > 0;
  const answers = draft.chosen.reply !== undefined || draft.chosen.draft_reply !== undefined;
  return (
    <Card title="3. In a conversation" description="An email often gets replies. Decide what this rule does with them.">
      <Stack gap={4}>
        <RadioGroup
          label="Which messages in a conversation?"
          name="threadScope"
          value={draft.threadScope}
          onChange={(threadScope) => set({ threadScope: threadScope as ThreadScope })}
          options={[
            { value: "until_replied", label: "Only until I have written in it", hint: "Once you join a conversation it is yours: this rule leaves its later emails alone. Automatic replies do not count as yours." },
            { value: "first", label: "Only the first message", hint: "Replies are never handled by this rule, whoever writes them." },
            { value: "every", label: "Every message", hint: "Each reply that fits is handled like a new email. Choose this when nothing may be missed, for example to pass on every invoice." },
          ]}
        />
        {draft.threadScope !== "every" && <span className="ui-muted">When the conversation cannot be read, the rule leaves the email alone and says so, instead of guessing.</span>}
        {ai && draft.threadScope !== "first" && (
          <Checkbox
            label="Keep handling a conversation without asking the AI again"
            hint="Later emails stay with this rule when it handled the one before. The AI is asked again when the subject changes, when you undo or reject something it did there, or when you edit the rule. Anything it would send then waits for your approval."
            checked={draft.keepConversation}
            onChange={(event) => set({ keepConversation: event.target.checked })}
          />
        )}
        {answers && draft.threadScope !== "first" && (
          <Checkbox
            label="Answer every message, not just once"
            hint="Normally this rule sends its reply, or writes a draft, at most once per conversation."
            checked={draft.answerEveryTime}
            onChange={(event) => set({ answerEveryTime: event.target.checked })}
          />
        )}
      </Stack>
    </Card>
  );
}
