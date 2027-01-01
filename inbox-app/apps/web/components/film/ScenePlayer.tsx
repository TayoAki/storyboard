"use client";

import { Player, type PlayerRef } from "@remotion/player";
import { useEffect, useRef, useState } from "react";
import { Film, FILM } from "./Film";
import { SCENE } from "./parts";
import { SCENES, type SceneName } from "./scenes";
import "./film.css";

/**
 * Plays one scene, or the whole film, over and over while it is on screen.
 * Someone who asked their system for less movement sees the last picture.
 */
export function ScenePlayer({ scene, controls = false }: { scene: SceneName | "film"; controls?: boolean }) {
  const player = useRef<PlayerRef>(null);
  // Starts by itself (muted: a browser holds back anything that could make a sound until the first click) and rests while out of sight.
  const box = useRef<HTMLDivElement>(null);
  // Drawn in the browser only: whether to move is not known before that.
  const [moves, setMoves] = useState<boolean | null>(null);
  useEffect(() => setMoves(!matchMedia("(prefers-reduced-motion: reduce)").matches), []);
  useEffect(() => {
    if (!moves || !box.current) return;
    const seen = new IntersectionObserver(([entry]) => (entry?.isIntersecting ? player.current?.play() : player.current?.pause()), { threshold: 0.3 });
    seen.observe(box.current);
    return () => seen.disconnect();
  }, [moves]);

  const film = scene === "film";
  const { component, frames } = film ? { component: Film, frames: FILM.frames } : SCENES[scene];
  const size = film ? FILM : SCENE;
  const says = film ? "A short film: email is sorted, answered, tidied and stopped, a call becomes notes, and a rule is written in plain words." : SCENES[scene].says;
  return (
    <div ref={box} className="film-player" role={controls ? undefined : "img"} aria-label={says} style={film ? { maxWidth: "none", aspectRatio: `${FILM.width} / ${FILM.height}` } : undefined}>
      {moves !== null && (
        <Player
          key={scene} ref={player} component={component} durationInFrames={frames} compositionWidth={size.width} compositionHeight={size.height} fps={size.fps}
          loop autoPlay={moves} controls={controls} initialFrame={moves ? 0 : film ? 60 : frames - 5} style={{ width: "100%", height: "100%" }}
          clickToPlay={controls} spaceKeyToPlayOrPause={controls} initiallyMuted showVolumeControls={false} numberOfSharedAudioTags={0}
        />
      )}
    </div>
  );
}
