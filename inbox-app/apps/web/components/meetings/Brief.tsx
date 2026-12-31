import { statementText, type BriefItem, type SaidRef } from "@app/core";
import type { MeetingBrief, MeetingWho } from "@app/db";
import Link from "next/link";
import { Alert, Badge, Card, DateTime, Section, Stack } from "@/components/ui";
import styles from "./meetings.module.css";

/**
 * A preparation as it is shown. Every line names who wrote it, quotes the
 * email and links to it. All of it is plain text, and there is no button here
 * that puts any of it into an email.
 */

const EmailLink = ({ threadId, subject, at, address }: { threadId: string; subject: string; at: Date; address?: string | null }) => (
  <span className="ui-muted">From <Link href={`/mail/thread/${encodeURIComponent(threadId)}`}>{subject || "an email without a subject"}</Link>, <DateTime value={at} dateOnly />{address && `, sent from ${address}`}</span>
);
const Unchecked = () => <Badge tone="warn">The sender could not be confirmed</Badge>;

function Statement({ item }: { item: BriefItem }) {
  return (
    <li>
      <strong>{statementText(item)}</strong>
      <blockquote className={styles.quote}>“{item.quote}”</blockquote>
      <Stack gap={1}>
        <EmailLink threadId={item.threadId} subject={item.subject} at={item.at} address={item.address} />
        {item.wroteAfter && <span className="ui-muted">{item.byOwner ? "They" : "You"} wrote again in this conversation on <DateTime value={item.wroteAfter} dateOnly />. Look there to see whether it was answered.</span>}
        {!item.senderChecked && <span><Unchecked /></span>}
      </Stack>
    </li>
  );
}
function Said({ label, said }: { label: string; said: SaidRef | null }) {
  if (!said) return null;
  return (
    <div>
      <span className="ui-muted">{label}</span>
      <blockquote className={styles.quote}>“{said.excerpt}{said.cut && " …"}”</blockquote>
      <EmailLink threadId={said.threadId} subject={said.subject} at={said.at} /> {!said.senderChecked && <Unchecked />}
    </div>
  );
}

const GROUPS: { group: BriefItem["group"]; title: string }[] = [
  { group: "they_asked", title: "What they asked you" },
  { group: "you_promised", title: "What you said you would do" },
  { group: "they_promised", title: "What they said they would do" },
  { group: "you_asked", title: "What you asked them" },
  { group: "said", title: "Also in the emails" },
];
const count = (n: number, one: string, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;

export function BriefView({ brief, people }: { brief: MeetingBrief; people: MeetingWho[] }) {
  const { coverage } = brief;
  if (!coverage) return null;
  const nameOf = (email: string) => people.find((person) => person.email === email)?.name || email;
  const [silent, heard] = [brief.lastSaid.filter((one) => one.count === 0), brief.lastSaid.filter((one) => one.count > 0)];
  const current = new Set(people.map((person) => person.email));
  const seen = new Set([...brief.lastSaid.map((one) => one.email), ...coverage.skipped, ...coverage.notLookedAt]);
  const changed = [...current].some((email) => !seen.has(email)) || [...seen].some((email) => !current.has(email));
  return (
    <Stack gap={5}>
      {changed && <Alert tone="warn">The people in this meeting changed after this was written. Prepare it again.</Alert>}
      {brief.aiSkipped && <Alert tone="warn">{brief.aiSkipped}</Alert>}
      {coverage.emails === 0 ? (
        <Alert tone="info" title="There is nothing to go on">No emails between you and {people.length === 1 ? "this person" : "these people"} were found since <DateTime value={coverage.since} dateOnly />. This is all that can be said: nothing is looked up anywhere else.</Alert>
      ) : (
        <Alert tone="info" title={`Written from ${count(coverage.emails, "email")}`}>
          {coverage.from && <>From <DateTime value={coverage.from} dateOnly /> to <DateTime value={coverage.to!} dateOnly />, only between you and the people in this meeting. </>}
          {coverage.emails < 4 && "That is not much, so expect gaps. "}
          An AI picked the lines out, and each one was looked up in its email before it was kept. It can still miss things: open the email before you rely on a line.
        </Alert>
      )}
      {GROUPS.map(({ group, title }) => {
        const items = brief.items.filter((item) => item.group === group);
        return items.length > 0 && <Card key={group} title={title}><ul className={styles.lines}>{items.map((item) => <Statement key={`${item.messageId}${item.quote}`} item={item} />)}</ul></Card>;
      })}
      {coverage.emails > 0 && !brief.aiSkipped && brief.items.length === 0 && <Alert tone="info">Nothing in these emails stood out as a question, a promise or a fact to remember.</Alert>}
      {heard.length > 0 && (
        <Section title="Last emails" description="Word for word.">
          <Stack gap={4}>
            {heard.map((one) => (
              <Card key={one.email} title={nameOf(one.email)}><Stack gap={4}><Said label="They last wrote" said={one.theirs} /><Said label="You last wrote" said={one.yours} /></Stack></Card>
            ))}
          </Stack>
        </Section>
      )}
      <Card title="What was left out">
        <ul style={{ margin: 0, paddingLeft: "1.2em" }}>
          {coverage.emails > 0 && silent.length > 0 && <li>No emails were found with {silent.map((one) => nameOf(one.email)).join(", ")}.</li>}
          {brief.unproven > 0 && <li>{count(brief.unproven, "line")} by the AI, because the words could not be found in the email.</li>}
          {coverage.leftOut.otherPeople > 0 && <li>{count(coverage.leftOut.otherPeople, "email")} with people who are not in this meeting.</li>}
          {coverage.leftOut.automatic > 0 && <li>{count(coverage.leftOut.automatic, "automatic email")}, such as newsletters, out-of-office answers and invitations.</li>}
          {coverage.leftOut.notReallyYours > 0 && <li>{count(coverage.leftOut.notReallyYours, "email")} with your address as the sender that did not clearly come from you.</li>}
          {coverage.leftOut.onlyQuoted > 0 && <li>{count(coverage.leftOut.onlyQuoted, "email")} with nothing but quoted or forwarded text.</li>}
          {(coverage.leftOut.beyondLimit > 0 || coverage.partial) && <li>Older emails{coverage.leftOut.beyondLimit > 0 && `, ${coverage.leftOut.beyondLimit} of them seen`}: only the newest are read.</li>}
          {coverage.skipped.length > 0 && <li>{coverage.skipped.join(", ")}, because of your settings.</li>}
          {coverage.notLookedAt.length > 0 && <li>{count(coverage.notLookedAt.length, "more person", "more people")}: only the first {coverage.people} are looked at.</li>}
          <li>Comments your team wrote inside this app, and mail in other mailboxes. They are never read for this.</li>
        </ul>
      </Card>
    </Stack>
  );
}
