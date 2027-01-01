import { getDb, listFailures } from "@app/db";
import { HelpLink } from "@/components/help/HelpLink";
import { FailedActionCard, FailedJobCard } from "@/components/activity/FailureCards";
import { plural } from "@/components/activity/shared";
import { AutoRefresh } from "@/components/Buttons";
import { EmptyState, LinkButton, PageHeader, Section, Stack } from "@/components/ui";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";

export default async function FailuresPage() {
  const account = await currentAccount();
  if (!account) return null;
  const { jobs, actions } = await listFailures(getDb(), account.id);
  const unconfirmed = actions.filter((action) => action.status === "unknown");
  const failed = actions.filter((action) => action.status !== "unknown");
  const total = jobs.length + actions.length;

  return (
    <>
      <AutoRefresh seconds={5} />
      <PageHeader
        title="Failures"
        description={total > 0 ? `${plural(total, "thing")} did not finish. Each one says what was being attempted, what went wrong, and what is safe to do next.` : "Anything that did not finish, with what went wrong and what is safe to do next."}
        actions={<><HelpLink article="when-something-fails" /><LinkButton href="/activity?status=failed" size="sm">Failed emails in Activity</LinkButton></>}
      />
      {total === 0 ? (
        <EmptyState
          icon="check-circle"
          title="Nothing has failed"
          description="If an action fails after several tries, or an email is interrupted while sending, it will be listed here with a safe way to deal with it."
        />
      ) : (
        <Stack gap={6}>
          {unconfirmed.length > 0 && (
            <Section title="Emails that may have been sent" description="Check your Sent folder first. The app will not send these again unless you say they were not sent.">
              <Stack gap={3}>
                {unconfirmed.map((action) => (
                  <FailedActionCard key={action.id} action={action} />
                ))}
              </Stack>
            </Section>
          )}
          {failed.length > 0 && (
            <Section title="Actions that failed">
              <Stack gap={3}>
                {failed.map((action) => (
                  <FailedActionCard key={action.id} action={action} />
                ))}
              </Stack>
            </Section>
          )}
          {jobs.length > 0 && (
            <Section title="Background work that gave up" description="These were tried several times, a little later each time, and then stopped.">
              <Stack gap={3}>
                {jobs.map((job) => (
                  <FailedJobCard key={job.id} job={job} />
                ))}
              </Stack>
            </Section>
          )}
        </Stack>
      )}
    </>
  );
}
