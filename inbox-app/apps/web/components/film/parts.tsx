import { interpolate, spring, useCurrentFrame, useVideoConfig } from "remotion";
import type { CSSProperties, ReactNode } from "react";
import { Icon, type IconName } from "../ui/Icon";

/** The size every scene is drawn at. The player and the film scale it. */
export const SCENE = { width: 640, height: 420, fps: 30 } as const;

/** 0 to 1 from a frame on, with a little weight to it. */
export function useIn() {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  return (at: number, damping = 18) => spring({ frame: frame - at, fps, config: { damping, stiffness: 130, mass: 0.7 } });
}
/** A straight move between two frames, held before and after. */
export const ramp = (frame: number, from: number, to: number, a = 0, b = 1) => interpolate(frame, [from, to], [a, b], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
/** Text as if typed, two letters a frame unless told otherwise. */
export const typed = (text: string, frame: number, at: number, perFrame = 1.4) => text.slice(0, Math.max(0, Math.floor((frame - at) * perFrame)));

export const Chip = ({ hue, children, show = 1 }: { hue: string; children: ReactNode; show?: number }) => (
  <span className="film-chip" data-hue={hue} style={{ opacity: Math.min(1, show * 1.4), transform: `scale(${0.6 + 0.4 * show})` }}>{children}</span>
);

export function Window({ title, side, children, style }: { title: string; side?: ReactNode; children: ReactNode; style?: CSSProperties }) {
  return (
    <div className="film-window" style={style}>
      <div className="film-bar"><i /><i /><i /><strong>{title}</strong><span>{side}</span></div>
      {children}
    </div>
  );
}

export const Face = ({ name, hue }: { name: string; hue: string }) => <span className="film-face" data-hue={hue}>{name.slice(0, 1)}</span>;

/** A pointer that travels from one place to another and presses at the end. */
export function Cursor({ from, to, start, press }: { from: [number, number]; to: [number, number]; start: number; press: number }) {
  const frame = useCurrentFrame();
  const go = ramp(frame, start, press - 4);
  const eased = go * go * (3 - 2 * go);
  const down = 1 - 0.18 * Math.max(0, 1 - Math.abs(frame - press) / 4);
  return (
    <svg className="film-cursor" viewBox="0 0 24 24" width={26} height={26} style={{ left: from[0] + (to[0] - from[0]) * eased, top: from[1] + (to[1] - from[1]) * eased, opacity: ramp(frame, start, start + 6), transform: `scale(${down})` }}>
      <path d="M5 3l14 8.2-6.2 1.3L9.6 19z" />
    </svg>
  );
}

/** A button that dips when it is pressed. */
export function FilmButton({ press, icon, children, style }: { press: number; icon?: IconName; children: ReactNode; style?: CSSProperties }) {
  const frame = useCurrentFrame();
  const dip = Math.max(0, 1 - Math.abs(frame - press) / 5);
  return <span className="film-button" style={{ ...style, transform: `scale(${1 - dip * 0.07})` }}>{icon && <Icon name={icon} size={16} />}{children}</span>;
}
