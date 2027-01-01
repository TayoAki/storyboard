"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { flightAt, flightTime, restingPoint, type Point } from "./flight";

/**
 * A small pointer that flies to a thing on the screen and says what it is.
 * The idea comes from Clicky (Farza Majeed, MIT licence), where a cursor does
 * this on a Mac; this is our own version for a web page. It only points: it
 * never presses, and clicks go straight through it.
 */
type Request = { element: HTMLElement; say: string; done: () => void };
let show: ((request: Request) => void) | null = null;
let hide: (() => void) | null = null;
const STAY = 9000;

/** Resolves when it has arrived. */
export function pointAt(element: HTMLElement, say: string): Promise<void> {
  return new Promise((done) => (show ? show({ element, say, done }) : done()));
}
export const dismissPointer = () => hide?.();

const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

export function Pointer() {
  const [target, setTarget] = useState<Request | null>(null);
  const [arrived, setArrived] = useState(false);
  const mark = useRef<HTMLDivElement>(null);
  const place = useRef<Point | null>(null);

  useEffect(() => {
    show = (request) => {
      setArrived(false);
      setTarget(request);
    };
    hide = () => setTarget(null);
    return () => {
      show = hide = null;
    };
  }, []);

  useEffect(() => {
    if (!target) {
      place.current = null;
      return;
    }
    const { element, done } = target;
    element.scrollIntoView({ block: "center", inline: "nearest", behavior: calm() ? "instant" : "smooth" });
    let frame = 0;
    let landed = false;
    const launcher = document.querySelector("[data-companion-launcher]")?.getBoundingClientRect();
    const from = place.current ?? (launcher ? { x: launcher.left, y: launcher.bottom } : { x: innerWidth - 40, y: innerHeight - 40 });
    const began = performance.now();
    const length = calm() ? 0 : flightTime(from, restingPoint(element.getBoundingClientRect()));
    const draw = (now: number) => {
      if (!element.isConnected) return setTarget(null);
      // The goal is measured again every time, so that it follows a page that scrolls under it.
      const to = restingPoint(element.getBoundingClientRect());
      const t = length ? (now - began) / length : 1;
      const at = t >= 1 ? { ...to, lean: 0 } : flightAt(from, to, t);
      place.current = at;
      if (mark.current) {
        mark.current.style.transform = `translate(${at.x}px, ${at.y}px)`;
        mark.current.style.setProperty("--lean", `${at.lean}deg`);
        mark.current.dataset.side = at.x > innerWidth - 300 ? "left" : "right";
      }
      if (t >= 1 && !landed) {
        landed = true;
        setArrived(true);
        done();
      }
      frame = requestAnimationFrame(draw);
    };
    frame = requestAnimationFrame(draw);
    const away = setTimeout(() => setTarget(null), length + STAY);
    const press = () => setTarget(null);
    element.addEventListener("click", press);
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(away);
      element.removeEventListener("click", press);
      done(); // never leaves the assistant waiting
    };
  }, [target]);

  if (!target) return null;
  return createPortal(
    <div ref={mark} className="companion-pointer" data-companion data-arrived={arrived || undefined}>
      <svg width="26" height="26" viewBox="0 0 26 26" aria-hidden="true">
        <path d="M2 2 L23 10.5 L13.5 13.5 L10 23 Z" />
      </svg>
      {arrived && target.say && <span className="companion-bubble" role="status">{target.say}</span>}
    </div>,
    document.body,
  );
}
