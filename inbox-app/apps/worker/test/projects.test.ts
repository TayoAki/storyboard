import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  acceptProposal, archiveTaskProject, attachToSandboxMessage, fileThread, getAccount, getFiling, latestProjectRun, listFilingQuestions, listProjectFiles, listProjectThreads, mailOverview, mailReaderFor, orderProjects, pinProject,
  PROJECT_FILE_JOB, renameProjectFile, requestFiling, requestProjectSuggestions, saveProjectSettings, saveTaskProject, updateAccountSettings, type Db, type MailAccount,
} from "@app/db";
import { setProjectModel, type ProjectModel } from "../src/features/projects";
import { ACCOUNT, deliver, mailbox, reset, setupDb } from "./harness";
import { drain as run } from "./learning-helpers";

let db: Db;
let account: MailAccount;
beforeAll(async () => void (db = await setupDb()));
beforeEach(async () => { await reset(db); account = (await getAccount(db, ACCOUNT))!; asked = []; setProjectModel(model({})); });
afterAll(async () => { setProjectModel(null); await db.close(); });

const usage = { model: "stub", tokensIn: 100, tokensOut: 20 };
let asked: Parameters<ProjectModel["file"]>[0][] = [];
/** Answers by subject: [project name or null, confidence]. */
const model = (map: Record<string, [string | null, number]>, suggestion: { name: string; about: string; subjects: string[] }[] = []): ProjectModel => ({
  suggest: async ({ emails }) => ({ usage, projects: suggestion.map(({ name, about, subjects }) => ({ name, about, threadIds: emails.filter((email) => subjects.includes(email.subject)).map((email) => email.threadId) })) }),
  file: async (input) => {
    asked.push(input);
    return { usage, answers: input.emails.map(({ threadId, subject }) => { const [name, confidence] = map[subject] ?? [null, 0.9]; return { threadId, projectId: input.projects.find((project) => project.name === name)?.id ?? null, confidence, reason: "Because" }; }) };
  },
});
/** New mail is looked at half a minute later: here at once. */
const drain = async () => {
  const noModel = { classify: async () => ({ ruleId: null, confidence: 1, reason: "none" }) } as never;
  await run(db, noModel);
  await db.query("update jobs set run_at = now() where type = $1 and status = 'queued'", [PROJECT_FILE_JOB]);
  await run(db, noModel);
  await db.query("delete from jobs where type = $1", [PROJECT_FILE_JOB]); // the next one may come within the same half minute
};
const mail = (subject: string, threadId: string, from = "ann@x.test") => deliver(db, { from, subject, body: "plain words", threadId });
const project = async (name: string) => { const made = await saveTaskProject(db, ACCOUNT, { name, notes: `All of ${name}`, color: 1, dueDay: null }); if (!made.ok) throw new Error(made.error); return made.id; };
const inProject = async (id: string) => (await listProjectThreads(db, ACCOUNT, id)).map((thread) => thread.subject).sort();
const attach = (messageId: string, name: string) => attachToSandboxMessage(db, ACCOUNT, messageId, [{ id: `f_${name}`, name, type: "application/pdf", content: Buffer.from("pdf") }]);

describe("filing new mail", () => {
  it("files what it is sure of, asks about the rest, and changes nothing in the mailbox", async () => {
    const shop = await project("Shop");
    setProjectModel(model({ Floor: ["Shop", 0.95], Paint: ["Shop", 0.5], Maybe: ["Shop", 0.1] }));
    await mail("Before", "t0");
    await drain();
    expect(asked).toEqual([]); // off until switched on
    await saveProjectSettings(db, ACCOUNT, { auto: true });
    const id = await mail("Floor", "t1");
    for (const [subject, thread] of [["Paint", "t2"], ["Maybe", "t3"], ["News", "t4"]]) await mail(subject!, thread!);
    const before = await mailbox(db, id);
    await drain();
    expect(await inProject(shop)).toEqual(["Floor"]);
    expect((await listFilingQuestions(db, ACCOUNT)).map((thread) => thread.subject)).toEqual(["Paint"]);
    expect((await getFiling(db, ACCOUNT, "t3"))?.state).toBe("none");
    expect(asked).toHaveLength(1);
    expect(await mailbox(db, id)).toEqual(before);
    expect((await mailOverview(db, account)).projects).toEqual([]);
    await pinProject(db, ACCOUNT, shop, true);
    expect((await mailOverview(db, account)).projects).toMatchObject([{ name: "Shop", unread: 1 }]);
    // The next email of the conversation follows without a question.
    await attach(await mail("Re: Floor", "t1"), "INV-7.pdf");
    await db.query("update project_threads set read_at = null where thread_id = 't1'");
    await drain();
    expect(asked).toHaveLength(1);
  });

  it("keeps the person's answer, learns from it, and never asks the same thing again", async () => {
    const [shop, fair] = [await project("Shop"), await project("Fair")];
    await saveProjectSettings(db, ACCOUNT, { auto: true });
    setProjectModel(model({ Stand: ["Shop", 0.95], Booth: ["Shop", 0.95] }));
    await mail("Stand", "t1");
    await drain();
    expect(await fileThread(db, account, "t1", fair)).toEqual({ ok: true });
    await mail("Stand again", "t1");
    await mail("Booth", "t2");
    await drain();
    expect(await getFiling(db, ACCOUNT, "t1")).toMatchObject({ projectId: fair, state: "filed", source: "user" });
    const [own, other] = asked.at(-1)!.projects;
    expect(other!.yes[0]).toContain("ann@x.test | Stand");
    expect(own!.no[0]).toContain("Stand");
    // Out of every project, and the AI gives the same wrong answer: no question.
    await fileThread(db, account, "t2", null);
    await db.query("update project_threads set state = 'waiting', source = 'ai' where thread_id = 't2'");
    await mail("x", "t9");
    await drain();
    expect((await getFiling(db, ACCOUNT, "t2"))?.state).toBe("none");
    expect(await inProject(shop)).toEqual([]);
    // Taken back: looked at afresh.
    await fileThread(db, account, "t2", null, { forget: true });
    await drain();
    expect(await inProject(shop)).toEqual(["Booth"]);
  });

  it("leaves archived projects, other mailboxes and missing conversations alone", async () => {
    const [shop, old] = [await project("Shop"), await project("Old")];
    await archiveTaskProject(db, ACCOUNT, old, true);
    await mail("Hello", "t1");
    expect(await fileThread(db, account, "t1", old)).toMatchObject({ ok: false });
    expect(await fileThread(db, account, "gone", shop)).toMatchObject({ ok: false, error: "That conversation was not found." });
    expect(await getFiling(db, ACCOUNT, "gone")).toBeNull();
    expect(await fileThread(db, { ...account, id: "acct_other" }, "t1", shop)).toMatchObject({ ok: false });
    expect(await pinProject(db, ACCOUNT, old, true)).toMatchObject({ ok: false });
    expect(await orderProjects(db, ACCOUNT, [shop, old])).toBe(false);
  });

  it("goes through older mail once, and again after a new project", async () => {
    const shop = await project("Shop");
    await mail("Floor", "t1");
    await mail("Stand", "t2");
    await drain();
    setProjectModel(model({ Floor: ["Shop", 0.95], Stand: ["Fair", 0.95] }));
    const ask = () => requestFiling(db, ACCOUNT, mailReaderFor(db, account));
    expect(await ask()).toEqual({ ok: true, threads: 2 });
    await drain();
    expect(await inProject(shop)).toEqual(["Floor"]);
    expect(await ask()).toEqual({ ok: true, threads: 0 });
    const fair = await project("Fair");
    expect(await ask()).toEqual({ ok: true, threads: 1 });
    await drain();
    expect(await inProject(fair)).toEqual(["Stand"]);
  });

  it("stops at the daily AI limit and keeps what waits", async () => {
    await project("Shop");
    await saveProjectSettings(db, ACCOUNT, { auto: true });
    await updateAccountSettings(db, ACCOUNT, { dailyTokenBudget: 1000 });
    await db.query("insert into project_runs (id, mail_account_id, kind, status, model, tokens_in) values ('r0', $1, 'suggest', 'done', 'stub', 2000)", [ACCOUNT]);
    await mail("Floor", "t1");
    await drain();
    expect(asked).toEqual([]);
    expect((await getFiling(db, ACCOUNT, "t1"))?.state).toBe("waiting");
    expect(await latestProjectRun(db, ACCOUNT, "file")).toMatchObject({ status: "failed" });
  });
});

describe("a first list of projects", () => {
  it("makes nothing until it is approved, and then only from what was shown", async () => {
    for (const [subject, thread] of [["Floor", "t1"], ["Paint", "t2"], ["Stand", "t3"], ["Booth", "t4"]]) await mail(subject!, thread!);
    await drain();
    setProjectModel(model({}, [{ name: "Shop", about: "The shop", subjects: ["Floor", "Paint"] }, { name: "Fair", about: "", subjects: ["Stand", "Booth"] }]));
    const { id } = await requestProjectSuggestions(db, ACCOUNT);
    expect(await requestProjectSuggestions(db, ACCOUNT)).toEqual({ id });
    await drain();
    const made = (await latestProjectRun(db, ACCOUNT, "suggest"))!;
    expect(made).toMatchObject({ status: "ready", proposal: [{ name: "Shop", exists: false, threads: [{}, {}] }, { name: "Fair" }] });
    expect(await db.query("select 1 from task_projects")).toEqual([]);

    await fileThread(db, account, "t4", null);
    expect(await acceptProposal(db, ACCOUNT, id, [{ name: "A", about: "", threadIds: [] }, { name: "a", about: "", threadIds: [] }], true)).toMatchObject({ ok: false });
    expect(await acceptProposal(db, ACCOUNT, id, [{ name: "New shop", about: "The shop", threadIds: ["t1", "t2", "t3", "t4", "other"] }], true)).toEqual({ ok: true, projects: 1, threads: 4 });
    expect(await acceptProposal(db, ACCOUNT, id, [{ name: "B", about: "", threadIds: [] }], true)).toMatchObject({ ok: false });
    await drain();
    const [shop] = await db.query<{ id: string; pinned: boolean }>("select id, pinned_at is not null as pinned from task_projects");
    expect(shop!.pinned).toBe(true);
    expect(await inProject(shop!.id)).toEqual(["Floor", "Paint", "Stand"]);
  });
});

describe("files", () => {
  it("lists them under clear names, which the person can change", async () => {
    const shop = await project("Shop");
    await attach(await mail("Your order", "t1"), "INV-7.pdf");
    await attach(await mail("Again", "t1"), "INV-8.pdf");
    await fileThread(db, account, "t1", shop);
    const files = () => listProjectFiles(db, ACCOUNT, { id: shop, name: "Shop" });
    const month = new Date().toISOString().slice(0, 7);
    expect((await files()).map((file) => file.name)).toEqual([`${month} Shop invoice.pdf`, `${month} Shop invoice (2).pdf`]);
    const [first] = await files();
    expect(await renameProjectFile(db, ACCOUNT, first!.messageId, first!.fileId, "Floor bill")).toEqual({ ok: true });
    expect((await files())[0]).toMatchObject({ name: "Floor bill.pdf", original: first!.original, renamed: true });
    await renameProjectFile(db, ACCOUNT, first!.messageId, first!.fileId, "");
    expect((await files())[0]!.renamed).toBe(false);
    expect(await renameProjectFile(db, "acct_other", first!.messageId, first!.fileId, "x")).toMatchObject({ ok: false });
    await fileThread(db, account, "t1", null);
    expect(await files()).toEqual([]);
  });
});
