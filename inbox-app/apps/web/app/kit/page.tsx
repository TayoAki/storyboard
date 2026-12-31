import { Card, CodeBlock, Kbd, LinkButton, PageHeader, Row, Section, Stack } from "@/components/ui";
import { notFound } from "next/navigation";
import { devPagesEnabled } from "@/lib/nav";
import "./kit.css";
import { ActionsDemo } from "./_sections/actions";
import { ChecksDemo } from "./_sections/checks";
import { ComposeDemo } from "./_sections/compose";
import { ControlsDemo } from "./_sections/controls";
import { ListsDemo } from "./_sections/lists";
import { DataDemo } from "./_sections/data";
import { FeedbackDemo } from "./_sections/feedback";
import { FormsDemo } from "./_sections/forms";
import { LayoutDemo } from "./_sections/layout";
import { OverlaysDemo } from "./_sections/overlays";
import { ShellDemo } from "./_sections/shell";

export const metadata = { title: "UI kit · Inbox app" };

const SECTIONS = [
  ["themes", "Themes and shell"],
  ["actions", "Actions"],
  ["forms", "Forms"],
  ["feedback", "Feedback"],
  ["overlays", "Overlays"],
  ["layout", "Layout"],
  ["data", "Data"],
  ["lists", "Long lists and panes"],
  ["compose", "Compose and pickers"],
  ["controls", "Controls, code and diff"],
  ["checks", "First-wave fixes"],
] as const;

export default function KitPage() {
  // A developer page: not found in production unless ENABLE_KIT=1.
  if (!devPagesEnabled()) notFound();
  return (
    <>
      <PageHeader
        title="UI kit"
        description="Every shared component with its variants and states. Build screens from these; the usage notes are in components/ui/README.md."
        actions={<LinkButton href="#data" icon="chart">Jump to data</LinkButton>}
      />
      <Stack gap={7}>
        <Card title="How to use it" description="One import for everything.">
          <Stack gap={3}>
            <CodeBlock>{`import { Button, Card, Field, Input, PageHeader, useToast } from "@/components/ui";`}</CodeBlock>
            <Row gap={2} aria-label="Sections" role="navigation">
              {SECTIONS.map(([id, label]) => (
                <LinkButton key={id} size="sm" variant="ghost" href={`#${id}`}>
                  {label}
                </LinkButton>
              ))}
            </Row>
            <p className="ui-muted">
              Switch the theme with the sun and moon button in the sidebar (top bar on phones). Try the keyboard too: <Kbd>Tab</Kbd> moves, <Kbd>Esc</Kbd> closes anything that opened.
            </p>
          </Stack>
        </Card>
        <Section id="themes" title="Themes and shell" description="The same components in light and dark, and the navigation with many screens.">
          <ShellDemo />
        </Section>
        <Section id="actions" title="Actions">
          <ActionsDemo />
        </Section>
        <Section id="forms" title="Forms">
          <FormsDemo />
        </Section>
        <Section id="feedback" title="Feedback">
          <FeedbackDemo />
        </Section>
        <Section id="overlays" title="Overlays">
          <OverlaysDemo />
        </Section>
        <Section id="layout" title="Layout">
          <LayoutDemo />
        </Section>
        <Section id="data" title="Data">
          <DataDemo />
        </Section>
        <Section id="lists" title="Long lists and panes" description="For a mail client and clean-up screens: thousands of rows, and a list beside a reader.">
          <ListsDemo />
        </Section>
        <Section id="compose" title="Compose and pickers" description="Writing an email, choosing recipients, rules, labels and dates.">
          <ComposeDemo />
        </Section>
        <Section id="controls" title="Controls, code and diff">
          <ControlsDemo />
        </Section>
        <Section id="checks" title="First-wave fixes" description="Live checks for the kit problems reported after the first wave.">
          <ChecksDemo />
        </Section>
      </Stack>
    </>
  );
}
