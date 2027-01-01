import { AbsoluteFill, useCurrentFrame } from "remotion";
import { Icon } from "../ui/Icon";
import { Face, ramp, typed, useIn, Window } from "./parts";

const SHARE = [0.4, 0.7, 1, 0.8, 0.55, 0.9, 0.6];

/** What is said, and what comes of it. */
export function VoiceScene() {
  const frame = useCurrentFrame();
  const enter = useIn();
  const talks = (from: number, to: number) => ramp(frame, from, from + 6) * (1 - ramp(frame, to - 6, to));
  const first = talks(26, 74);
  const second = talks(126, 152);
  const loud = Math.max(first, second);
  const words = frame < 112 ? typed("Tell her Friday works", frame, 30, 0.6) : typed("Yes, send it", frame, 130, 0.7);
  const sent = enter(158);
  return (
    <AbsoluteFill className="film-scene">
      <Window title="Can we move Thursday’s delivery?">
        <div className="film-chat">
          <div className="film-letter" style={{ opacity: enter(4), transform: `translateY(${(1 - enter(4)) * 14}px)` }}>
            <span className="film-head"><Face name="Maria" hue="green" /><strong>Maria Lindqvist</strong><em>09:12</em></span>
            <p>Could it come on Friday morning instead?</p>
          </div>
          <div className="film-letter film-reply" style={{ opacity: enter(80), transform: `translateY(${(1 - enter(80)) * 14}px)` }}>
            <span className="film-head"><Icon name="edit" size={15} /><strong>Your reply</strong><em style={{ opacity: sent }}>Sent</em></span>
            <p style={{ whiteSpace: "pre-line", minHeight: 48 }}>{typed("Hi Maria,\nFriday morning works for us.", frame, 84, 1.9)}</p>
          </div>
        </div>
      </Window>
      <div className="film-note film-talk" style={{ opacity: enter(16) }}>
        <Icon name={sent > 0.5 ? "check" : "mic"} size={17} />
        <span className="film-wave">{SHARE.map((share, at) => <i key={at} style={{ height: 4 + loud * share * (11 + 7 * Math.sin(frame / 2.4 + at * 1.7)) }} />)}</span>
        <span style={{ minWidth: 190 }}>{words || "Hold, and talk"}</span>
      </div>
    </AbsoluteFill>
  );
}
