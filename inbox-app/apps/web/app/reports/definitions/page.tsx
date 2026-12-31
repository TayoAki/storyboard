import { REPORT_DEFINITIONS } from "@app/core";
import { SectionNav, PageHeader, Card, Row, Stack } from "@/components/ui";
import { REPORT_LINKS } from "@/components/reports/frame";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";

/** The written definitions the code is tested against. Shown also while reports are off, so they can be read first. */
export default async function DefinitionsPage() {
  if (!(await currentAccount())) return null;
  return (
    <>
      <PageHeader title="How things are measured" description="Every figure in the email reports, in plain words." />
      <SectionNav label="Email reports" links={REPORT_LINKS} />
      <Stack gap={5}>
        <nav aria-label="On this page"><Row gap={3}>{REPORT_DEFINITIONS.map((definition) => <a key={definition.id} href={`#${definition.id}`}>{definition.title}</a>)}</Row></nav>
        {REPORT_DEFINITIONS.map((definition) => (
          <Card key={definition.id} id={definition.id} title={definition.title} style={{ scrollMarginTop: 72 }}><Stack gap={3}>{definition.text.map((text) => <p key={text} style={{ margin: 0, maxWidth: "72ch" }}>{text}</p>)}</Stack></Card>
        ))}
      </Stack>
    </>
  );
}
