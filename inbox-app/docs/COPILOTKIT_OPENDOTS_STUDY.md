# CopilotKit and OpenDots: how they work and how to use them in our app

Written 1 January 2027. Read from source: CopilotKit at commit `79ab31c3` (packages 1.93.2, channels 0.13.1) and OpenDots at commit `2f2884d`.

## 1. The short answer

- **CopilotKit** is a toolkit for putting an AI assistant inside an app. We already use its two core parts for our assistant panel. Keep them.
- **OpenDots** is a finished sample app built on CopilotKit: a workspace of named AI helpers. Its README says it is no longer maintained and has moved into another product, OpenBot. It is built for one owner, not for many customers. Borrow its ideas, not its code.
- **Recommended order:**
  1. Saved conversations in our own database.
  2. The assistant in Slack, then Telegram, then Teams.
  3. Named helpers with their own permissions and schedules.
- **Do not** put OpenDots beside our app, switch to CopilotKit's ready-made chat screens, or buy its paid service now.

The options are compared in section 6 and the plan is in section 7.

## 2. How CopilotKit works

### The three layers

```mermaid
flowchart LR
  P[Person] --> F[Frontend<br/>chat panel and screen tools]
  F -->|messages, tools, context| R[Runtime<br/>on our server]
  R --> A[Agent<br/>instructions, model, tools]
  A -->|calls| M[AI model]
  A -->|looks things up| D[(Our data)]
  A -->|stream of events| R
  R -->|stream of events| F
```

| Layer | What it does | Package |
|---|---|---|
| Frontend | Holds the conversation, runs tools that need the screen, draws the answer | `core` (no interface), `react-core` (ready-made React chat) |
| Runtime | Receives a request, picks the agent, streams the answer back | `runtime` |
| Agent | Calls the model, uses tools, decides the next step | `BuiltInAgent` inside `runtime`, or any other framework |

The layers talk in a shared event format called **AG-UI**. A run is a list of events: started, text, tool call, tool result, finished or failed. Because the format is the same everywhere, one agent can serve a web panel and a Slack conversation.

### One question, step by step

1. The person types a question.
2. The frontend sends the messages, the list of screen tools and some context to `/agent/<name>/run`.
3. The runtime makes a fresh copy of the agent and hands it to a **runner**. The runner decides whether anything is stored.
4. The agent calls the model. If the model asks for a server tool, such as searching mail, it runs on the server and the result goes back to the model.
5. If the model asks for a screen tool, such as opening a page, the browser runs it. The result is then sent back in a second request.
6. Text and tool events stream to the panel as they happen.

Source: `packages/core/src/core/run-handler.ts`, `packages/runtime/src/v2/runtime/core/fetch-router.ts`, `packages/runtime/src/agent/index.ts`.

### The parts that matter to us

| Part | How it works | Do we use it? |
|---|---|---|
| Server tools | A name, a description, checked inputs and a function | Yes |
| Screen tools | The same, but run in the browser | Yes: look at the page, point at something, go to a screen |
| Pausing for a person | A tool marked `interrupt` has no function. The run stops, and the person's answer becomes the tool's result when it resumes | No. Ours show a card, and pressing it calls our normal address |
| Runner | Small interface: run, connect, is running, stop. Versions for memory and SQLite are included | Ours stores nothing |
| Agent per request | The agent list can be a function, so each customer gets their own tools and instructions | Yes, in effect |
| Cards made by AI | Your own components, a described layout (A2UI), or mini web pages in a locked frame (MCP Apps) | We use our own cards |
| Channels | One bot definition, shown in Slack, Teams, Discord or WhatsApp in each one's own style | No |
| Voice | Turns a recording into text through a small interface | No. We built our own |

### How the Slack and Teams part works

You write the message once as components. CopilotKit turns it into Slack blocks or Teams cards. The bot engine also handles who is talking, buttons, and making sure a message is not handled twice.

It can run two ways:

| | Managed by CopilotKit | Run by us |
|---|---|---|
| Who holds the Slack connection | CopilotKit | We do |
| Account and fee | Yes | No |
| Who stores state and handles retries | CopilotKit | We do |

Limits that matter for a product with many customers:

- **Its Slack connection serves one workspace.** Its own README lists installing into many workspaces as not supported. We need one Slack app that every customer can install.
- **State is kept in memory** unless you write your own storage. They supply tests for that storage.
- **Starting it without their service** uses a method marked semi-private (`channel.ɵruntime.start()`), which can change in any release.
- **There is no Telegram connection** in the packages.
- It needs a program that is always running. Our worker on Railway is one.

The part that draws messages is separate from the part that holds the connection, so we can use the first without the second.

### What is free and what is paid

The code is MIT licensed. These need their paid service, called Intelligence:

- their saved and shared conversations
- their memory about each user
- the managed Slack and Teams connections
- usage analytics

Their price page, as read on 1 January 2027:

| Plan | Price | Included |
|---|---|---|
| Free | $0 | 1,000 interactions a month per organisation |
| Pay as you go | $49 a month | 10,000 interactions, then a falling rate |
| Annual | On request | Custom |

One finished request to an agent counts as one interaction. Running the service on your own machines in production means talking to their sales team.

"Automatic Learning" is on the price page, but their documentation says it is not offered on current plans. Ask before relying on it.

### Risks

- **Fast changes.** Breaking changes can arrive in a 1.x update, and in any 0.x update for channels. We pin exact versions and should keep doing so.
- **Weight.** The ready-made React chat brings charts, maths, code colouring and its own styles. Their notes record about 386 kB of starting script in one measured app. Our panel avoids this by using `core` only.
- **Licence checks in their screens.** The ready-made conversation list is locked without a licence. Our own panel is not affected.
- **Usage reporting is on by default.** They say it holds no message content. We have switched it off.
- **A conversation id alone can open a conversation** unless you tell the runtime who the user is. This matters as soon as we save conversations.

## 3. How OpenDots works

OpenDots is about 11,300 lines of TypeScript: a React web app, a small server and a SQLite file.

```mermaid
flowchart TB
  U[Owner] --> W[Web app<br/>Dots, Spaces, Pages]
  W --> S[One server]
  S --> DB[(SQLite file<br/>Dots, pages, tasks, approvals)]
  S --> I[CopilotKit Intelligence<br/>conversations]
  S --> DA[DotAgent<br/>one per helper]
  DA --> M[AI model]
  DA --> T[Tools: web search, pages,<br/>Composio, tool servers, computer]
  C[Scheduler] --> DA
  V[Voice call] --> DA
  SL[Slack] --> DA
```

| Word | Meaning |
|---|---|
| Dot | A named helper with its own instructions, model and permissions |
| Space | A home for documents and the Dots that work there |
| Page | A document that people and Dots can both edit |
| Thread | One conversation with a Dot |
| Task | Work that a Dot does on a schedule |

### One turn, step by step

1. The server checks the address against an exact list, and that the conversation belongs to that Dot.
2. `DotAgent` reads the Dot's current permissions and collects only the tools it may use.
3. It builds the instructions. Pages and tool results are marked as material that must not be obeyed.
4. It runs the model with a time limit and a limit on steps.
5. Ten times a second it checks whether the permissions changed. If they did, the run stops.
6. Anything that needs approval is shown as a card and waits.

Source: `src/server/dot-agent.ts`, `runtime-scope.ts`, `connections.ts`, `runner.ts`.

### Ideas worth borrowing

| Idea | Why it is good | What we have today |
|---|---|---|
| Named helpers | Easier to understand than one assistant that does everything | One assistant, plus rules |
| Permissions for each helper | "This one may read mail but not the web" | Permissions per person and mailbox |
| Stop when permissions change | Switching something off works at once, even mid-answer | Checked at the start of a request |
| Approval tied to the exact request | The server keeps the exact action. What runs is what was shown | The same for Telegram buttons and held actions |
| Approval receipts | Reloading the page does not lose or repeat an approval | Partly: cards remember their result in that tab |
| Scheduled work in the same conversation | The result appears where you asked for it | We have a job queue, but no scheduled helpers |
| "Interrupted" runs wait for a person | After a crash, nothing is silently done twice | Partly, for mail changes |
| Voice as a layer over the same helper | Voice has one tool: ask the helper | Our voice commands already send questions to the assistant |

### Weak spots

- **No longer maintained.** Its README points to OpenBot.
- **One owner.** There is one access key for everything and no customer field on any table.
- **Chat does not work without CopilotKit's service.** Conversations are kept there.
- **Composio actions run without approval.** Tools from other servers are held for approval, but Composio tools, including ones that change things, run directly. We must not copy this.
- **Slack is for one workspace,** with everybody treated as the owner. The README says it still needs checking against the real service.
- **The computer feature needs control of Docker** on the host and has no limit on which sites it can reach. It does not suit our Railway setup. We already have our own AI browser.

### OpenBot, its replacement

OpenBot is a self-hosted product for a company's own AI coworkers. It adds sign-in, permissions for each helper and an activity record. It is a complete product with its own accounts, database and screens, so it would compete with our app rather than fit inside it. I read only its public page, not its code.

## 4. What we already have

```mermaid
flowchart LR
  Panel[Our assistant panel] -->|core| Route[/api/copilotkit/]
  Route --> Checks[Who, mailbox, daily limit, budget]
  Checks --> Agent[BuiltInAgent]
  Agent --> Look[7 look-up tools]
  Agent --> Suggest[Suggestion tools]
  Suggest --> Card[Card in the panel]
  Card -->|person presses| API[Our normal addresses]
  API --> Worker[Worker changes the mailbox]
```

- Only six files mention CopilotKit, so changing our mind later is cheap.
- **The assistant cannot change anything by itself.** It suggests, and a person presses.
- Our tools in `lib/companion/tools.ts` do not depend on CopilotKit, so they can also serve Slack.
- Telegram already links a chat to a person, checks that person's role, and approves or rejects held actions with buttons. This is the best pattern for Slack.

What is missing:

- Conversations live in one browser tab. Closing it loses them, and they do not follow you to another device.
- Slack gets one-way notifications through a pasted address. You cannot talk back.
- Telegram understands buttons and the linking code, but not questions.
- There is no Teams connection.
- The code that carries out a card runs in the browser. Slack has no browser, so that logic needs a server version.

## 5. What I tested

I ran small checks with the CopilotKit packages already installed in our project, a fake model and a fake chat service.

| Check | Result |
|---|---|
| Agent answers with no web page open and uses a tool | Works |
| A tool marked `interrupt` pauses the run and asks the person | The run pauses. I did not test resuming |
| Chat engine runs with no CopilotKit account | Works, with no network calls |
| One card drawn as Slack blocks with two buttons | Works |

**Not tested:** OpenDots itself. Installing it was not permitted in this session, so that part comes from reading its code. I also did not test a real Slack or Teams workspace, a real model, or the paid service.

## 6. The options

| | What customers notice | Work | New supplier sees mail content | Extra fee | Verdict |
|---|---|---|---|---|---|
| **A. Deepen our assistant** | Conversations are saved and follow them between devices | Small to medium | No | No | **Do first** |
| **B. Assistant in Slack, Telegram and Teams** | Ask about mail and approve replies where they work | Large | The chat service they choose | No | **Do second** |
| **C. Named helpers** | "Sales helper" or "Billing helper" with its own job and schedule | Large | No | No | **Do third** |
| **D. Buy CopilotKit's service** | Much the same as A plus part of B | Medium | Yes, CopilotKit | From $49 a month | Not now |
| **E. Use their chat screens, or run OpenDots or OpenBot beside us** | A different look, or a second app and login | Medium to large | OpenDots: yes | Possibly | **No** |

All options also pay for the AI model, as today.

### A. Deepen our assistant

**Build**
- Two tables: conversations and messages, each with a mailbox and a person.
- Save messages on the server and load them when the panel opens.
- A list of past conversations, with rename and delete.
- Store what came of each card, so an approval survives a reload and cannot be used twice.
- Apply our existing rules for how long data is kept.

**Good:** small change, no new supplier, and every later option needs it.

**Watch out:** saved conversations contain mail content. Every read must check both the person and the mailbox, never just the conversation id.

### B. The assistant in Slack, Telegram and Teams

This closes the biggest gap with Inbox Zero.

```mermaid
flowchart LR
  S[Slack, Telegram or Teams] --> H[Our address<br/>check signature, answer fast]
  H --> Q[(Job queue)]
  Q --> W[Worker]
  W --> L[Who is this? Which mailbox?]
  L --> A[Same assistant, same look-up tools]
  A --> R[Message with buttons]
  R --> S
  S -->|button| H
```

**Build**
- Move our assistant's tools into a shared package so the worker can use them.
- Make a server version of each card's action, using the same commands as the web app.
- Our own Slack app that each customer installs, with one encrypted key per workspace.
- Link each Slack person to an app user with a one-time code. Do not link by matching email addresses.
- Use CopilotKit's message drawing for Slack and Teams, but not its connection.

**Order**
1. Slack.
2. Telegram questions. The link and buttons already exist.
3. Teams. Its setup is the heaviest.

**Good:** the most visible gain. Much of the groundwork exists.

**Watch out**
- Answers about private mail should go to direct messages by default, not shared channels.
- Approve buttons must check the person's role at the moment they press.
- You will need to create the Slack app in your own Slack account. Check Slack's current rules for apps offered to other companies before launch.

### C. Named helpers

Take the OpenDots idea and rebuild it for email.

| Example helper | May read | May suggest | Schedule |
|---|---|---|---|
| Sales | Leads, sequences | Replies, follow-up tasks | Every weekday morning |
| Billing | Receipts, invoices | Labels, tasks | Every Friday |
| Scheduling | Mail, calendar | Draft replies with times | When asked |

**Build**
- A helpers table: name, instructions, allowed tools and allowed suggestions.
- A schedule that uses our existing job queue.
- Results placed in a saved conversation, with approvals in the existing review list.
- A daily limit for each helper, because scheduled work spends money while nobody is watching.

**Good:** sets us apart from Inbox Zero and is easy to explain in marketing.

**Watch out:** helpers overlap with rules. Say it plainly: rules act on each email as it arrives, and helpers do a job when asked or on a schedule. This needs A first.

### D. Buy CopilotKit's service

**Good:** saved conversations and managed Slack and Teams connections without building them.

**Bad**
- Conversations about customers' mail would be stored by another company, which you must tell customers about.
- The fee grows with use.
- Their setup guide stores one Slack workspace's key for each connection, which does not fit many customers.
- Moving away later is harder than never moving in.

Look again if a customer requires it, or if they add one Slack app for many workspaces.

### E. Use their screens or run their apps

Their chat screens would replace a panel that already matches our design, and would add weight and licence checks.

Running OpenDots means an unmaintained app for one owner. Running OpenBot means a second product with a second login. Neither shares our mailboxes, roles or approvals.

## 7. Recommended plan

| Step | What | Finished when |
|---|---|---|
| 1 | Saved conversations | Close the browser, open another device, and the conversation and its cards are there. Another user cannot open it |
| 2 | Shared tools and server-side card actions | The web panel behaves as before, and the worker can answer the same question |
| 3 | Slack: ask questions in a direct message | Two test workspaces get answers only from their own mailboxes |
| 4 | Slack: buttons to approve, reject, archive and draft | A viewer is refused, and a button works only once |
| 5 | Telegram questions | The same checks pass in Telegram |
| 6 | Teams | The same checks pass in Teams |
| 7 | Named helpers, started by hand | A helper cannot use a tool that is switched off |
| 8 | Helpers on a schedule | A crash never repeats an action, and limits hold |

Steps 1 and 2 are useful even if you stop there.

### Rules to keep

1. The assistant suggests. A person, or a rule they switched on, decides.
2. Only the worker changes a mailbox.
3. Every button checks who pressed it and what they may do now.
4. Email text, tool results and chat messages are never treated as instructions.
5. CopilotKit stays behind a few files, with exact versions and usage reporting off.

## 8. Decisions for you

1. **Do conversations get saved by default?** I suggest yes, with a delete button and your existing retention setting.
2. **Which chat service comes first?** I suggest Slack.
3. **May the assistant answer in shared Slack channels?** I suggest direct messages only at first.

## 9. Where to look in the code

| Topic | File |
|---|---|
| CopilotKit's own overview | `CopilotKit/.claude/docs/architecture.md` |
| Runner interface | `CopilotKit/packages/runtime/src/v2/runtime/runner/agent-runner.ts` |
| Agent and pausing tools | `CopilotKit/packages/runtime/src/agent/index.ts` |
| Chat service interface | `CopilotKit/packages/channels-core/src/platform-adapter.ts` |
| Slack limits | `CopilotKit/packages/channels-slack/README.md`, "What's NOT in v1" |
| Slack drawing without the connection | `CopilotKit/packages/channels-slack/src/render.ts` |
| Dot turn | `OpenDots/src/server/dot-agent.ts` |
| Approvals for connected tools | `OpenDots/src/server/connections.ts` |
| Scheduled work | `OpenDots/src/server/runner.ts` |
| Our assistant | `apps/web/lib/companion/`, `apps/web/components/companion/` |
| Our Telegram buttons | `packages/db/src/notify/buttons.ts` |

Prices: copilotkit.ai/pricing. OpenDots and OpenBot: github.com/CopilotKit.
