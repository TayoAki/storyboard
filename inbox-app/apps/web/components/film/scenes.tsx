import { AbsoluteFill, useCurrentFrame } from "remotion";
import { Icon } from "../ui/Icon";
import { MeetingScene } from "./MeetingScene";
import { VoiceScene } from "./VoiceScene";
import { Chip, Cursor, Face, FilmButton, ramp, typed, useIn, Window } from "./parts";

const MAIL = [
  { from: "Maria Lindqvist", subject: "Can we move Thursday’s delivery?", label: "Needs reply", hue: "green" },
  { from: "Papertrail Shop", subject: "20% off everything until Sunday", label: "Marketing", hue: "orange", gone: true },
  { from: "Ana Ruiz", subject: "Invitation: Project kickoff", label: "Calendar", hue: "blue" },
  { from: "The Weekly Field", subject: "Five ideas for a slower January", label: "Newsletter", hue: "purple" },
  { from: "Tom Avery", subject: "Quick question about your lead flow", label: "Cold email", hue: "red", gone: true },
  { from: "Skylane Air", subject: "Your receipt for Lisbon", label: "Receipts", hue: "green" },
];
const ROW = 54;

/** Mail arrives, each email gets its label, and the noise leaves by itself. */
export function SortedScene() {
  const frame = useCurrentFrame();
  const enter = useIn();
  const leaves = MAIL.filter((mail) => mail.gone).map((_, at) => enter(92 + at * 10, 24));
  let top = 0;
  const gone = leaves.filter((leave) => leave > 0.5).length;
  return (
    <AbsoluteFill className="film-scene">
      <Window title="Inbox" side={<><Icon name="archive" size={14} /> Archived <b>{gone}</b></>}>
        <div className="film-list" style={{ height: ROW * 6 }}>
          {MAIL.map((mail, at) => {
            const arrived = enter(4 + at * 5);
            const leave = mail.gone ? leaves[mail.label === "Marketing" ? 0 : 1]! : 0;
            const y = top;
            top += ROW * (1 - leave);
            return (
              <div key={mail.from} className="film-row" style={{ top: y, opacity: arrived * (1 - leave), transform: `translate(${leave * 260}px, ${(1 - arrived) * -26}px)` }}>
                <Face name={mail.from} hue={mail.hue} />
                <span className="film-text"><strong>{mail.from}</strong><span>{mail.subject}</span></span>
                <Chip hue={mail.hue} show={enter(44 + at * 6, 12)}>{mail.label}</Chip>
              </div>
            );
          })}
        </div>
      </Window>
      <div className="film-note" style={{ opacity: ramp(frame, 124, 134) }}><Icon name="undo" size={15} /> 2 put away. You can undo each one.</div>
    </AbsoluteFill>
  );
}

/** One sentence in the chat does an afternoon of tidying. */
export function ChatScene() {
  const frame = useCurrentFrame();
  const enter = useIn();
  const ask = "Clear out last week’s newsletters";
  const bubble = (at: number) => ({ opacity: enter(at), transform: `translateY(${(1 - enter(at)) * 16}px)` });
  const done = enter(118);
  return (
    <AbsoluteFill className="film-scene">
      <Window title="Assistant">
        <div className="film-chat">
          <p className="film-mine" style={bubble(4)}>{typed(ask, frame, 8)}<i style={{ opacity: frame < 36 && frame % 16 < 8 ? 1 : 0 }} /></p>
          <div className="film-theirs" style={bubble(44)}>
            <p>I found <b>34 newsletters</b> from 9 senders. You opened two of them.</p>
            <div className="film-stack">
              {["The Weekly Field", "Papertrail Digest"].map((name, at) => (
                <span key={name} style={{ opacity: enter(56 + at * 5), transform: `translateX(${ramp(frame, 112 + at * 3, 124 + at * 3, 0, 40)}px)` }}><Icon name="mail" size={14} /> {name}<b>{[14, 11][at]}</b></span>
              ))}
            </div>
            <FilmButton press={108} icon="archive">Archive 34 emails</FilmButton>
          </div>
          <p className="film-theirs film-good" style={{ opacity: done, transform: `translateY(${(1 - done) * 16}px)` }}><Icon name="check-circle" size={17} /> Done. One press brings them back.</p>
        </div>
      </Window>
      <Cursor from={[560, 380]} to={[172, 272]} start={80} press={108} />
    </AbsoluteFill>
  );
}

/** A question comes in; the answer is already written. */
export function DraftScene() {
  const frame = useCurrentFrame();
  const enter = useIn();
  const reply = "Hi Maria,\nFriday morning works. I have moved your delivery to 9:00, and the driver will call first.\nBest, Sam";
  return (
    <AbsoluteFill className="film-scene">
      <Window title="Can we move Thursday’s delivery?" side={<Chip hue="green" show={enter(24, 12)}>Needs reply</Chip>}>
        <div className="film-chat">
          <div className="film-letter" style={{ opacity: enter(4), transform: `translateY(${(1 - enter(4)) * 14}px)` }}>
            <span className="film-head"><Face name="Maria" hue="green" /><strong>Maria Lindqvist</strong><em>09:12</em></span>
            <p>Could it come on Friday morning instead? We will not have anyone on site before then.</p>
          </div>
          <div className="film-letter film-reply" style={{ opacity: enter(36), transform: `translateY(${(1 - enter(36)) * 14}px)` }}>
            <span className="film-head"><Icon name="edit" size={15} /><strong>Your reply</strong><em style={{ opacity: ramp(frame, 116, 124) }}>Draft ready</em></span>
            <p style={{ whiteSpace: "pre-line", minHeight: 96 }}>{typed(reply, frame, 46, 1.9)}</p>
            <FilmButton press={144} icon="send">Send</FilmButton>
          </div>
        </div>
      </Window>
      <Cursor from={[560, 400]} to={[106, 368]} start={120} press={144} />
      <div className="film-note" style={{ opacity: enter(152) }}><Icon name="check" size={15} /> Sent when you say so, never before.</div>
    </AbsoluteFill>
  );
}

const SENDERS = [["Papertrail Shop", 48, 0], ["Daily Deals", 41, 1], ["Growth Rocket", 33, 2], ["Northbank Offers", 27, 1]] as const;
/** The senders nobody reads, stopped in one press. */
export function UnsubscribeScene() {
  const frame = useCurrentFrame();
  const enter = useIn();
  return (
    <AbsoluteFill className="film-scene">
      <Window title="Mail you never open" side={<>last 3 months</>}>
        <div className="film-list" style={{ height: 264 }}>
          {SENDERS.map(([name, count, read], at) => {
            const shown = enter(4 + at * 5);
            const ticked = enter(30 + at * 6, 12);
            const stopped = enter(92 + at * 7, 14);
            return (
              <div key={name} className="film-row" style={{ top: at * 66, height: 66, opacity: shown * (1 - stopped * 0.35), transform: `translateY(${(1 - shown) * 18}px)` }}>
                <span className="film-tick" style={{ transform: `scale(${0.7 + 0.3 * ticked})` }} data-on={ticked > 0.4 || undefined}>{ticked > 0.4 && <Icon name="check" size={13} />}</span>
                <span className="film-text">
                  <strong style={{ textDecoration: stopped > 0.5 ? "line-through" : undefined }}>{name}</strong>
                  <span>{count} emails, {read} opened</span>
                </span>
                <span className="film-meter"><i style={{ width: `${Math.max(0, shown * (count / 48) * 100 * (1 - stopped))}%` }} /></span>
                <span style={{ width: 84, textAlign: "right" }}><Chip hue="green" show={stopped}>Stopped</Chip></span>
              </div>
            );
          })}
        </div>
        <div style={{ padding: "12px 18px 16px" }}><FilmButton press={86}>{frame < 90 ? "Unsubscribe from 4" : "149 fewer emails"}</FilmButton></div>
      </Window>
      <Cursor from={[560, 400]} to={[142, 361]} start={58} press={86} />
    </AbsoluteFill>
  );
}

/** Plain words turn into a rule that can be read back. */
export function RuleScene() {
  const frame = useCurrentFrame();
  const enter = useIn();
  const line = "Send receipts to my accountant and file them away";
  const card = enter(56);
  const step = (at: number) => ({ opacity: enter(at), transform: `translateX(${(1 - enter(at)) * -18}px)` });
  return (
    <AbsoluteFill className="film-scene">
      <Window title="New rule">
        <div className="film-chat" style={{ gap: 18 }}>
          <div className="film-input">{typed(line, frame, 6)}<i style={{ opacity: frame < 50 && frame % 16 < 8 ? 1 : 0 }} /></div>
          <div className="film-rule" style={{ opacity: card, transform: `scale(${0.95 + 0.05 * card})` }}>
            <div style={step(62)}><em>When</em><Icon name="tag" size={17} /> An email is a receipt or an invoice</div>
            <div style={step(74)}><em>Then</em><Icon name="send" size={17} /> Forward it to <b>books@lindqvist.test</b></div>
            <div style={step(84)}><em /><Icon name="tag" size={17} /> Add the label <Chip hue="green" show={enter(90, 12)}>Receipts</Chip></div>
            <div style={step(94)}><em /><Icon name="archive" size={17} /> Take it out of the inbox</div>
          </div>
          <div className="film-ask" style={{ opacity: enter(112), transform: `translateY(${(1 - enter(112)) * 14}px)` }}><Icon name="shield" size={17} /> Forwarding asks you first.</div>
        </div>
      </Window>
    </AbsoluteFill>
  );
}

/** Each scene, how long it runs, and what it shows in words for anyone who does not see it. */
export const SCENES = {
  sorted: { component: SortedScene, frames: 175, says: "Emails arrive, each gets a label, and two that are noise leave the inbox by themselves." },
  chat: { component: ChatScene, frames: 190, says: "Somebody asks the assistant to clear out last week’s newsletters. It finds 34 and archives them after a press." },
  voice: { component: VoiceScene, frames: 190, says: "Somebody says: tell her Friday works. The answer is written, and after a yes it is sent." },
  meeting: { component: MeetingScene, frames: 190, says: "A call is written down while two people talk. Then a decision, a task and a follow-up email appear." },
  draft: { component: DraftScene, frames: 200, says: "A customer asks to move a delivery. An answer is already written and waits for Send." },
  unsubscribe: { component: UnsubscribeScene, frames: 165, says: "Four senders that are never read are ticked and stopped with one press." },
  rule: { component: RuleScene, frames: 175, says: "A sentence about receipts turns into a rule that forwards, labels and files them, and asks before forwarding." },
} as const;
export type SceneName = keyof typeof SCENES;
