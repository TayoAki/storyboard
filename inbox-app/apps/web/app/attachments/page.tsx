import { DRIVE_APPS, may, type DriveApp } from "@app/core";
import { appsFromEnv, countDriveWaiting, driveIsLooking, getApp, getDb, getDriveSettings, listDriveFiles, listDriveQuestions, listDrives, listFolders } from "@app/db";
import Link from "next/link";
import { ConnectApp } from "@/components/apps/AppControls";
import { AppLogo } from "@/components/apps/AppLogo";
import { FeatureNote } from "@/components/company/FeatureNote";
import { DriveFiles } from "@/components/drive/DriveFiles";
import { DriveSwitches, Folders, UseDrive, Words } from "@/components/drive/DriveSetup";
import { HelpLink } from "@/components/help/HelpLink";
import { Refresh } from "@/components/projects/Refresh";
import { RoleNote } from "@/components/tools/RoleNote";
import { Alert, Card, PageHeader, Row, Stack } from "@/components/ui";
import { currentMember } from "@/lib/account";
import "@/components/apps/apps.css";

export const dynamic = "force-dynamic";
export const metadata = { title: "Attachments · Inbox app" };

export default async function AttachmentsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const member = await currentMember();
  if (!member) return null;
  const { account, actor } = member;
  const db = getDb();
  const manage = may(actor, "mailbox");
  const act = may(actor, "act");
  const problem = (await searchParams).problem;
  const [settings, drives, folders, questions, files, waiting, looking, google, microsoft] = await Promise.all([
    getDriveSettings(db, account.id), listDrives(db, account.id), listFolders(db, account.id), listDriveQuestions(db, account.id), listDriveFiles(db, account.id), countDriveWaiting(db, account.id), driveIsLooking(db, account.id), getApp(db, "googledrive"), getApp(db, "one_drive"),
  ]);
  const { drive } = settings;
  const broken = drive && (drive.status === "failed" || drive.status === "paused");
  const choices = folders.map(({ id, path }) => ({ id, path }));
  const canConnect = manage && appsFromEnv() !== null;
  const offers = (Object.keys(DRIVE_APPS) as DriveApp[]).map((slug) => ({ slug, name: DRIVE_APPS[slug], app: slug === "one_drive" ? microsoft : google, held: drives.find((entry) => entry.app === slug) }));
  return (
    <>
      {(waiting > 0 || looking) && <Refresh />}
      <PageHeader title="Attachments" description="The files people send you, saved in the right folder of your own drive." actions={<HelpLink article="attachments" />} />
      <FeatureNote feature="filing" />
      <RoleNote need="mailbox" />
      <Stack gap={6}>
        {typeof problem === "string" && <Alert tone="bad" title="The drive was not connected">{problem.slice(0, 200)}</Alert>}
        {!drive ? (
          <>
            <ul className="app-grid">
              {offers.map(({ slug, name, app, held }) => (
                <li key={slug} className="app-tile">
                  <header><AppLogo name={name} logo={app?.logo ?? null} /><div><strong>{name}</strong></div></header>
                  <p>{slug === "one_drive" ? "Personal OneDrive, or the one of your work." : "Your own Google Drive."}</p>
                  <footer>{held ? manage && <UseDrive id={held.id} primary>Use this drive</UseDrive> : canConnect && app?.ready ? <ConnectApp slug={slug} name={name} way={app.way} back="/attachments" /> : <span className="ui-muted">{manage ? "Not available on this server." : "Not connected."}</span>}</footer>
                </li>
              ))}
              {account.provider === "sandbox" && (
                <li className="app-tile">
                  <header><AppLogo name="Sample drive" logo={null} /><div><strong>Sample drive</strong></div></header>
                  <p>Looks and works the same, with nothing behind it. For a look around.</p>
                  <footer>{manage && <UseDrive id="sample">Use the sample drive</UseDrive>}</footer>
                </li>
              )}
            </ul>
            <Card title="How it works">
              <ol style={{ margin: 0, paddingLeft: "var(--s-5)", display: "grid", gap: "var(--s-2)" }}>
                <li>Connect your drive and choose the folders files may go to.</li>
                <li>Say in your own words what belongs where.</li>
                <li>Look at what it would do with your latest attachments, and put right what is wrong. Then switch it on.</li>
              </ol>
              <p className="ui-muted" style={{ marginBottom: 0 }}>Nothing is ever shared with anybody, and your email stays as it is.</p>
            </Card>
          </>
        ) : (
          <>
            {broken && <Alert tone="bad" title={drive.status === "paused" ? `${drive.name} is paused` : `${drive.name} is not working`} actions={<Link href={`/apps/${drive.app}?account=${drive.id}`}>Open its page</Link>}>{drive.error ?? "Nothing is saved until it is resumed."}</Alert>}
            {waiting === 0 && looking && <Alert tone="info">Going through your latest email…</Alert>}
            {waiting > 0 && <Alert tone="info">{waiting === 1 ? "1 attachment is being looked after." : `${waiting} attachments are being looked after.`}</Alert>}
            {questions.length > 0 && <Card flush title={`Where do these belong? (${questions.length})`} description="Your answer also teaches the AI."><DriveFiles mode="question" files={questions} folders={choices} act={act} /></Card>}
            {settings.auto && files.length > 0 && <Done files={files} folders={choices} act={act} />}
            <Folders folders={folders} manage={manage} driveName={drive.name} />
            <Words key={settings.instructions} instructions={settings.instructions} manage={manage} act={act} ready={folders.length > 0} />
            <DriveSwitches auto={settings.auto} ask={settings.ask} manage={manage} ready={folders.length > 0} problem={settings.problem} drives={drives} drive={drive.id} />
            {!settings.auto && files.length > 0 && <Done files={files} folders={choices} act={act} />}
            {canConnect && <Row gap={2}>{offers.filter((offer) => !offer.held && offer.app?.ready).map(({ slug, name, app }) => <ConnectApp key={slug} slug={slug} name={name} way={app!.way} back="/attachments" variant="secondary">{`Connect ${name}`}</ConnectApp>)}</Row>}
          </>
        )}
      </Stack>
    </>
  );
}
const Done = (props: Omit<Parameters<typeof DriveFiles>[0], "mode">) => <Card flush title="Lately" description="What became of your attachments. You can move each one, or take it out again."><DriveFiles mode="done" {...props} /></Card>;
