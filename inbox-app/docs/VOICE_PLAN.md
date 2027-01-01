# Voice control: the plan

Written 2027-01-01. Nothing here is built yet. Sources: OpenWhispr at `9e05c67`, Inbox Zero at `1eff924`, our Timmy project at `95790df`, and our own code.

## 1. What it is

**Hold a key, say what should happen, let go, and it happens.** "Archive this." "Snooze it until Monday." "Tell Siobhan Friday works." Later, without touching anything: the app goes through new mail aloud and you answer.

## 2. What others have

| | Write by voice | Ask by voice | Act on mail by voice | Hands-free |
|---|---|---|---|---|
| **Inbox Zero** | Yes, in chat and in the email editor. The raw words are inserted | Yes, a live conversation | **No.** Its instructions tell the voice not to claim it changed any mail. What was said becomes text to send to the chat | No |
| **Gmail Live** | Separate Gmail voice features exist; not studied | Yes, with sources. Phones, paid plans, US English | None listed in Google's announcement | Questions only |
| **Superhuman** | Yes, a finished draft from loose talk. Phones, best in English | Not checked | Said to be coming to phones. Not seen | Not seen |
| **Ours today** | No | Yes: hold to talk in the assistant, with the browser's own recognition | No: the assistant shows a card, and a hand presses it | No |

So dictation alone only catches up. **Doing things by voice is where we get ahead**, and it suits us: nearly everything here can already be undone.

## 3. What it feels like

**One way in.** Hold `V` on any mail screen, or press the microphone at the top of every page or in any writing box. A small bar at the bottom shows a moving level and then the words. Let go and it acts. Escape drops it.

**What it does depends on where you are:**

| Where | You say | What happens |
|---|---|---|
| An email or the list | "Archive this and open the next one" | Done at once, with the usual Undo |
| An email | "Snooze until Monday at nine" | Done at once, with Undo |
| An email | "Tell her Friday works, and ask for the invoice" | A reply in your style opens, ready to read |
| A writing box | "Thursday works, no wait, Friday" | "Friday works." is put at the cursor |
| Selected text | "Make this shorter" | Shown as a change to accept |
| Anywhere | "What did Ines say about the quote?" | The assistant answers, aloud if you like |
| Anywhere | "Archive all newsletters older than a month" | A card with the count. "Do it" presses it |

## 4. How what you say becomes an action

Three steps, tried in this order. The first two cover most use, and the first needs no AI.

1. **Known commands.** A fixed list of phrases matched in code: archive, next, back, open, star, mark unread, snooze (with a time), label (with a name), reply, undo, go to a screen. It calls the same handlers as the keyboard shortcuts (`useMailKeys`), so rights, undo and mistakes work as they do now. Two in one sentence ("archive this and open the next one") run in order. If only part is understood, nothing runs.
2. **Writing.** In a writing box, the words are tidied: fillers out, corrections applied, punctuation in. Your meaning is never changed and a dictated question is never answered.
3. **Everything else** goes to the assistant that exists, with its tools and cards.

### Safety rules

- **AI never acts by itself.** Step 1 acts on the person's own words by fixed rules. Step 3 still only fills in a card.
- **Nothing is sent by a single sentence.** "Send it" works only with the finished email on screen, after the app says who it goes to, and the undo time still applies.
- **"Do it" presses a card only when exactly one is waiting,** and it was shown before you started talking.
- **Emails cannot give commands.** The microphone is off while the app reads aloud, so an email saying "archive everything" is not heard as you.
- **Deleting, blocking, paying and changing rules always need a press.**
- **Recordings are not kept.** They go to the transcription service and are dropped. The log holds seconds and cost, never words. The same is checked for the service before launch.

## 5. What we take from OpenWhispr

It is a desktop program (Electron, with native parts for each system), so it cannot be dropped into a web app. Its licence, MIT, allows use in something we sell, provided its notice goes with any code we copy. What is worth having is what it learned:

| From OpenWhispr | For us |
|---|---|
| The rules of its clean-up prompt: the speaker is never talking to the AI; "no wait" keeps only the correction | Step 2 |
| Its dictionary: names sent along as a hint, within each service's size limit | Filled automatically from your contacts, labels and projects |
| Its guard for a known fault: on silence, a service may return the hints as if they were said (`dictionaryEchoFilter.js`) | So silence never becomes a command |
| Spoken replies to a waiting card only when there is exactly one | "Do it" |
| Hands-free rules: "uh-huh" does not interrupt, a stop word does, two words or more do | Phase 3 |
| A test harness that plays recorded lines and changes nothing | Our tests |

**Left out:** its installed offline models, shortcuts that work in other programs, a wake word, meeting recording. Each needs an installed program. Someone who has OpenWhispr can already dictate into our app with it.

### What we take from Timmy

Timmy already has a tidy version of the talking part, built for the web after OpenWhispr's example. It is the better starting point for our microphone code.

| From Timmy (`src/lib/dictation.ts`, `src/components/Dictation.tsx`) | For us |
|---|---|
| Hold to talk, or tap once to keep listening and tap again to finish; Escape cancels | The same, on `V` in mail and on a key combination while typing |
| The bar says where the words will go ("Into: Reply") | The same, plus "Command" |
| With no field selected, the words go to the assistant | Our steps 1 and 3 |
| Names corrected after listening, by code, from the people in the workspace | A second safety net behind the hint, and the only one for the browser's recognition |
| A private mode: a small speech model runs inside the browser and no recording leaves the device (a 40 to 80 MB download, once) | A choice in Settings, in phase 1. Its speed and accuracy are not measured yet |
| Silence and known invented phrases are dropped; clear error messages with a way out | The same |

Timmy does not tidy speech ("no wait, Friday") and has no direct spoken mail commands. Those are new.

## 6. Which service does the listening

Tried on 2027-01-01 through OpenRouter, the gateway the app is already set up for: four sentences in one computer voice, with hard names. **A small sample: enough to choose a start, not to promise accuracy.**

| Service | Time for one sentence | Names, without a hint | Names, with a hint |
|---|---|---|---|
| **gpt-4o-mini-transcribe** | 0.3 to 0.5 s | Wrong | **All right** |
| whisper-large-v3-turbo | 0.4 to 1.8 s | Some wrong | No change |
| cohere/transcribe-2 | 0.3 to 0.4 s | Some wrong | No change |
| parakeet-tdt-0.6b-v3 | 0.2 to 0.5 s | Some wrong | Refuses hints sent this way |

**Start with gpt-4o-mini-transcribe.** A name left out of the hint came back wrong again, so the automatic name list is what makes this good. It cost about $0.002 per minute of speech. The choice is a setting.

**Without an AI key** the browser's own recognition is used where there is one, or the private mode from Timmy. Known commands then work fully; tidying and the assistant do not.

## 7. Build order

### Phase 1: say it and it happens
- Hold `V`, the microphone button, the bar with level and words
- Known commands on the list, an open email and "one by one"; undo by voice
- Dictation into every writing box, tidied
- Names from contacts, labels and projects, plus your own words in Settings
- "What can I say?" list, a Voice page in Settings, a step and a scene in the setup

**Done when** ten everyday tasks work by voice alone on the practice mailbox, a command acts within 1.5 seconds of letting go, and no test phrase triggers the wrong action.

### Phase 2: say roughly what you mean
- "Tell her Friday works" gives a finished reply in your style
- "Shorter", "warmer", "add that I am away next week" on a draft
- "Send it", after the app says who it goes to
- "Do it" on the assistant's cards

**Done when** reading, answering and sending an email takes no typing, and the hostile-email tests pass with voice on.

### Phase 3: hands-free, the one to show off
"Read me my inbox." On top of the existing "one by one" screen: who it is from and what they want in one or two sentences, then it waits. "Archive." "Tell them yes." "Skip." "Read it all." It ends with what was done and one Undo for all of it. Works with the phone in a pocket only as far as the browser allows, which has to be tried on real phones first.

**Done when** twenty emails can be handled without touching the screen.

### Later, if people ask
A flowing conversation you can interrupt at any time (costs more, and adds a second AI path to keep safe), and voice notes in Slack and Telegram, which fit the Slack phase.

## 8. Where it goes in the code

| Part | Place |
|---|---|
| Phrases, times and matching, pure and tested | `packages/core/src/voice/` |
| Name list and its limits | `packages/db/src/voice-words.ts` |
| Recording, level, browser fallback; replaces `companion/voice.ts` | `apps/web/components/voice/` |
| `POST /api/voice/hear`: audio in, words out, 2 minutes at most | `apps/web/app/api/voice/hear/` |
| `POST /api/voice/tidy` | `apps/web/app/api/voice/tidy/` |
| The call to the service. A second allowed door in `check-boundaries.mjs`, because a queue is too slow here | `apps/web/lib/voice/hear.ts` |
| Mail actions | Existing `useMailKeys` and `useMailActions`, no second way |
| Hands-free | On top of `FocusScreen.tsx` |
| Database | Columns, no new table: voice settings and own words per person; `kind` and `audio_seconds` on `companion_turns`, so limits and costs count together |

## 9. How it is tested

- **Phrases:** several hundred written ways to say each command, plus sentences that must do nothing ("I should archive this some day", silence, the hints coming back).
- **Recordings:** a set of lines in different voices and accents and with noise, replayed against the service. Run by hand, since it costs money.
- **Hostile mail:** emails that contain spoken-style orders, read aloud in hands-free.
- **Browsers:** Chrome, Safari, Firefox, iPhone, Android. Microphones differ most here, and a fake microphone in the tests does not show it.

## 10. What could go wrong

| Risk | What we do |
|---|---|
| A misheard command changes the wrong email | The words are shown, only whole matches run, everything in step 1 has Undo |
| Strong accents or noise | The recordings above, per accent, before promising anything |
| People do not know what to say | The list changes with the screen; the bar suggests two phrases |
| An office where nobody wants to talk | Voice only ever adds to keys and mouse |
| `V` clashes with something | It is free today, and can be changed like the other keys |
