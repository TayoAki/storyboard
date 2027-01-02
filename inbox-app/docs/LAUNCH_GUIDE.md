# Launch guide

What you do, in order, to turn the preview into a service customers can sign up for. Each step says what to copy and where it goes.

**Where settings go:** the Railway dashboard, project *spicy-takes*, service **inbox-web** → *Variables*. Where a step says “both”, set it on **inbox-worker** too. Never put a key in a chat, an email or the code.

**To see what is left:** open `/admin/config` in the app. It lists every step below as done or to do. It opens only for an address in `ADMIN_EMAILS` that signed in with Google, so do step 2 first.

`<APP_URL>` below is the app's address. Today that is `https://inbox-web-production.up.railway.app`.

## 1. The AI (OpenRouter)

1. Make an account at [openrouter.ai](https://openrouter.ai), add credit, and set a monthly limit on the key you create.
2. Set `LLM_API_KEY` to that key on **inbox-worker**, and on **inbox-web** if the assistant still says it is not set up.

**Check:** ask the assistant something. It answers.

## 2. Signing in (Google)

1. At [console.cloud.google.com](https://console.cloud.google.com) make a project. Under *Google Auth Platform* fill in the name, your support address and your domain, with *External* as the audience.
2. Create an *OAuth client*, type *Web application*, with this return address: `<APP_URL>/api/auth/google/callback`
3. Set `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`.
4. Set `AUTH_SECRET` to a long random text. This makes one:

   ```bash
   openssl rand -base64 32
   ```
5. Set `ADMIN_EMAILS` to your own Google address.
6. Press *Publish app* at Google. This is only for signing in (name and address), which needs no security review.

**Check:** sign out, and sign in with Google. `/admin/config` opens.

## 3. Mailboxes (Composio)

1. Both keys that were pasted into our chat should be replaced. In Composio, make a new key in the project you use for this app, set `COMPOSIO_API_KEY` on **both** services, and then delete the old key. Do the same for the older project, where its other products use it.
2. Connect your own Gmail and your own Outlook on *Mailboxes*. The first connection also tells Composio where to send notices of new mail; there is nothing to copy.

**Google's approval:** you do not need it to start. Mailboxes connect through Composio's own registration at Google and Microsoft, which Composio says [works in production](https://docs.composio.dev/docs/authentication/custom-app-vs-managed-app). Two things come with that:

- The approval screen shows Composio's name, not yours.
- Composio limits how fast its customers use the shared registration. Composio recommends your own registration once volume grows.

Your own registration at Google needs Google's verification for reading mail, which can include a paid security assessment. Apply for it early if you want your name on that screen. When you have it, set `COMPOSIO_AUTH_CONFIG_ID` (Gmail) and `COMPOSIO_OUTLOOK_AUTH_CONFIG_ID` (Outlook). People who are already connected then sign in once more.

**Company mailboxes:** some Microsoft 365 companies let only an administrator approve an app. The person then sees “Needs admin approval” and has to ask their administrator.

## 4. Payments (Stripe)

Do this in Stripe's test mode first, then once more with live keys.

1. Make a product for each paid plan (Starter, Plus, Professional), each with two monthly prices: one for a person, and one for an extra mailbox.
2. Copy `docs/plans.example.json`, put your own price ids (`price_…`) in place of the example's, and set the result as `SITE_PLANS_JSON` on **both**. It has to be on one line:

   ```bash
   node -p "JSON.stringify(require('./docs/plans.example.json'))"
   ```
3. Set `STRIPE_SECRET_KEY` on **both**.
4. Under *Webhooks* add the address `<APP_URL>/api/billing/webhook`, with the events `customer.subscription.*`, `invoice.*` and `checkout.session.completed`. Set its signing secret as `STRIPE_WEBHOOK_SECRET` on **both**.
5. Open the *customer portal* settings, switch on changing the payment method and the customer's details, and save.

**Check:** buy a plan with Stripe's test card `4242 4242 4242 4242`. *Plan and billing* shows the plan. Cancel it again.

## 5. Slack (optional)

1. At [api.slack.com/apps](https://api.slack.com/apps) choose *From an app manifest*. Paste `docs/slack-manifest.example.json` with your address in place of `YOUR-ADDRESS`.
2. Set `SLACK_CLIENT_ID`, `SLACK_CLIENT_SECRET` and `SLACK_SIGNING_SECRET` from *Basic Information*.
3. Turn on *Public distribution*, or only your own workspace can add it.

**Check:** *Channels* → Slack → connect, then write to the assistant there.

## 5b. The notetaker for video calls (optional)

It joins Google Meet, Zoom, Teams and Webex by itself. Recall.ai runs it and charges for each hour it listens: about $0.65 when this was written, the first five hours free.

1. Make an account at [recall.ai](https://www.recall.ai). Note the region you chose: the address of its dashboard begins with it, for example `us-west-2`.
2. Under *Developers* → *API keys*, make a key.
3. Set `RECALL_API_KEY` and `RECALL_REGION` on **both** services. Nothing else is needed: no notices to set up there.
4. Decide who gets it. Add `"notetaker"` to the `features` of the plans that should have it. Each mailbox gets 40 hours a month unless you set `NOTETAKER_HOURS`.

**Check:** *Meetings* → *Settings* → *The notetaker joins by itself*. Put a Google Meet link in a meeting that starts in 15 minutes, join it yourself, and let the notetaker in. Say a few sentences and leave. The notes are there some minutes later.

## 6. Your own address

1. Buy a domain. In Railway, **inbox-web** → *Settings* → *Networking* → *Custom domain*. Add the record it shows at your domain's seller.
2. Set `APP_URL` to the new address on **both**.
3. Change the return addresses at Google (step 2), Stripe (step 4) and Slack (step 5).
4. Composio keeps one address for its notices. In Composio, under *Webhooks*, remove the old one. Then connect a mailbox again: the app registers the new one.
5. Set `SITE_CONTACT_EMAIL` to an address somebody reads.

## 7. Words a lawyer should see

The terms and privacy pages (`/terms`, `/privacy`) are drafts. What is missing is marked on them: who you are, where data is kept, and who is responsible for what. Have a lawyer complete them before you take money.

## 8. Being told when it stops

Backups need nothing from you: Railway already copies the database every day, week and month.

For alerts, make a free account at a monitoring service such as [UptimeRobot](https://uptimerobot.com) or [Better Stack](https://betterstack.com), and have it open these two every five minutes:

| Address | Goes wrong when |
|---|---|
| `<APP_URL>/api/health` | the website or its database is down |
| `<APP_URL>/api/health?strict=1` | work has been waiting for ten minutes, which means the worker stopped and no email is being handled |

Both answer without the preview password.

## 9. One full run

Use a real Gmail and a real Outlook mailbox, with rules set to “Ask me first”. Neither service has been tried with a live mailbox yet, so this step is the one most likely to turn something up.

- [ ] Connect the mailbox. It shows “Connected”.
- [ ] The inbox shows the same conversations as Gmail or Outlook. Open one. Load the next page.
- [ ] Send yourself an email. It appears, and a rule handles it, within a minute.
- [ ] Approve the action. See the label (in Outlook: the category) in the real mailbox. Undo it.
- [ ] Archive, star and mark as unread. Each shows in the real mailbox.
- [ ] Write a reply with a file, and send it to another address of yours. Exactly one email arrives.
- [ ] Search for a word.
- [ ] Ask the assistant to find an email and draft an answer.
- [ ] Invite a second person, who signs in with Google and sees only their own mailbox.
- [ ] Buy a plan, then cancel it.
- [ ] Remove the mailbox. Composio no longer lists the connection.

## 10. Open the doors

The preview's database holds sample mail and anyone could sign in as anyone, so customers get a fresh one. In this order:

1. In Railway, add a new PostgreSQL to the project. Leave the old one as it is until you are sure.
2. Point `DATABASE_URL` on **both** services at the new one.
3. On **inbox-web** remove `LOAD_SAMPLE_DATA`, `ALLOW_DEV_LOGIN` and `ALLOW_SANDBOX_MAILBOX`. The app prepares the empty database when it starts.
4. Turn on backups for the new database: daily, weekly and monthly.
5. Sign in with Google and look at `/admin/config`. Only the preview password should be left.
6. Remove `PREVIEW_PASSWORD`. The site is open.

Do not skip step 3 or change the order: with `ALLOW_DEV_LOGIN` on and no preview password, a stranger can sign in as any address.
