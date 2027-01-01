import { AbsoluteFill, useCurrentFrame } from "remotion";
import { Icon } from "../ui/Icon";
import { Face, ramp, useIn, Window } from "./parts";

const SAID = [
  { who: "Nora", hue: "green", text: "Let us go with oak for the long wall.", at: 10 },
  { who: "You", hue: "blue", text: "Good. I will send the new quote tomorrow.", at: 34 },
];
const NOTES = [
  { icon: "check", what: "Decided", text: "Oak for the long wall", at: 84 },
  { icon: "calendar", what: "To do", text: "Send the new quote, tomorrow", at: 98 },
  { icon: "edit", what: "Ready", text: "A follow-up email to Nora", at: 112 },
] as const;

/** A call is written down while it happens, and becomes notes. */
export function MeetingScene() {
  const frame = useCurrentFrame();
  const enter = useIn();
  const rise = (at: number) => ({ opacity: enter(at), transform: `translateY(${(1 - enter(at)) * 14}px)` });
  const over = frame > 72;
  return (
    <AbsoluteFill className="film-scene">
      <Window title="Call with Fernhill Books" side={over ? <><Icon name="check" size={14} /> Finished</> : <><Icon name="record" size={14} /> Recording 0:{String(12 + Math.floor(frame / 30)).padStart(2, "0")}</>}>
        <div className="film-chat">
          {SAID.map((line) => (
            <div key={line.who} className="film-letter" style={rise(line.at)}>
              <span className="film-head"><Face name={line.who} hue={line.hue} /><strong>{line.who}</strong></span>
              <p>{line.text.split(" ").map((word, at) => <span key={at} style={{ opacity: ramp(frame, line.at + 4 + at * 2, line.at + 8 + at * 2) }}>{word} </span>)}</p>
            </div>
          ))}
          <div className="film-rule" style={{ opacity: enter(78), padding: "12px 16px" }}>
            {NOTES.map((note) => <div key={note.what} style={rise(note.at)}><em style={{ minWidth: 72 }}>{note.what}</em><Icon name={note.icon} size={17} /> {note.text}</div>)}
          </div>
        </div>
      </Window>
    </AbsoluteFill>
  );
}
