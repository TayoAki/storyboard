import { RunView } from "@/components/lab/RunView";
import { EmptyState, LinkButton, PageHeader } from "@/components/ui";
import { currentAccount } from "@/lib/account";
import { loadRunDetail } from "../../_data";

export const dynamic = "force-dynamic";

export default async function LabRunPage({ params }: { params: Promise<{ id: string }> }) {
  const account = await currentAccount();
  if (!account) return null;
  const detail = await loadRunDetail(account.id, (await params).id);
  const back = <LinkButton href="/lab" icon="arrow-left">Test your rules</LinkButton>;

  if (!detail) {
    return (
      <>
        <PageHeader title="Dry run" actions={back} />
        <EmptyState icon="eye" title="This run does not exist" description="It may have been deleted. Start a new one from the Test tab." />
      </>
    );
  }
  return (
    <>
      <PageHeader eyebrow="Test your rules" title="Dry run" description="What your rules would do with these emails. Nothing was changed or sent." actions={back} />
      <RunView initial={detail} />
    </>
  );
}
