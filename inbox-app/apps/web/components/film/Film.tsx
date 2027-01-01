import { AbsoluteFill, Sequence, useCurrentFrame } from "remotion";
import { Icon } from "../ui/Icon";
import { ramp, useIn } from "./parts";
import { SCENES, type SceneName } from "./scenes";

const PARTS: { scene: SceneName; title: string; text: string }[] = [
  { scene: "sorted", title: "Every email finds its place", text: "Labelled as it arrives. The noise steps aside." },
  { scene: "draft", title: "The answer is already written", text: "In your words, waiting for your yes." },
  { scene: "chat", title: "Ask, and it is done", text: "One sentence instead of an afternoon." },
  { scene: "voice", title: "Or just say it", text: "Hold a button, talk, and it happens." },
  { scene: "meeting", title: "Talk. The notes write themselves", text: "What was decided, and who does what." },
  { scene: "unsubscribe", title: "Stop what you never read", text: "The app asks the senders. You press once." },
  { scene: "rule", title: "Your own rules, in plain words", text: "Say it. Read it back. Change it any time." },
];
const OPEN = 75;
const CLOSE = 90;
const OVERLAP = 10;
const starts = PARTS.map((_, at) => OPEN - OVERLAP + PARTS.slice(0, at).reduce((sum, part) => sum + SCENES[part.scene].frames - OVERLAP, 0));
const END = starts.at(-1)! + SCENES[PARTS.at(-1)!.scene].frames - OVERLAP;
export const FILM = { width: 1280, height: 720, fps: 30, frames: END + CLOSE } as const;

function Fade({ frames, last = false, children, className }: { frames: number; last?: boolean; children: React.ReactNode; className: string }) {
  const frame = useCurrentFrame();
  const out = last ? 0 : ramp(frame, frames - OVERLAP, frames);
  return <AbsoluteFill className={className} style={{ opacity: ramp(frame, 0, OVERLAP) * (1 - out), transform: `translateY(${out * -18}px)` }}>{children}</AbsoluteFill>;
}

function Title({ title, text }: { title: string; text: string }) {
  const enter = useIn();
  const rise = (at: number) => ({ opacity: enter(at), transform: `translateY(${(1 - enter(at)) * 26}px)` });
  return <><span className="film-mark" style={{ transform: `scale(${enter(2, 11)})` }}><Icon name="mail" size={42} /></span><h1 style={rise(8)}>{title}</h1><p style={rise(16)}>{text}</p></>;
}

function Words({ title, text }: { title: string; text: string }) {
  const enter = useIn();
  return <div className="film-words"><h2 style={{ opacity: enter(4), transform: `translateX(${(1 - enter(4)) * -24}px)` }}>{title}</h2><p style={{ opacity: enter(12), transform: `translateX(${(1 - enter(12)) * -24}px)` }}>{text}</p></div>;
}

/** The whole product in half a minute, made of the same scenes the setup shows. */
export function Film() {
  return (
    <AbsoluteFill className="film">
      <Sequence durationInFrames={OPEN}><Fade frames={OPEN} className="film-title"><Title title="An inbox that looks after itself" text="And asks before it speaks for you." /></Fade></Sequence>
      {PARTS.map((part, at) => {
        const { component: Scene, frames } = SCENES[part.scene];
        return (
          <Sequence key={part.scene} from={starts[at]} durationInFrames={frames}>
            <Fade frames={frames} className="film-part"><Words title={part.title} text={part.text} /><div className="film-stage"><div><Scene /></div></div></Fade>
          </Sequence>
        );
      })}
      <Sequence from={END} durationInFrames={CLOSE}><Fade frames={CLOSE} last className="film-title"><Title title="Set it up in two minutes" text="Everything it does, you can undo." /></Fade></Sequence>
    </AbsoluteFill>
  );
}
