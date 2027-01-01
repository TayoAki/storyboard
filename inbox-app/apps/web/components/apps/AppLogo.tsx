"use client";

import { useCallback, useState } from "react";
import "./apps.css";

/** The app's own picture, or its first letter when there is none. */
export function AppLogo({ name, logo, size = 40 }: { name: string; logo: string | null; size?: number }) {
  const [broken, setBroken] = useState(false);
  // A picture that failed before the page came alive said so to nobody: ask it.
  const look = useCallback((image: HTMLImageElement | null) => { if (image?.complete && !image.naturalWidth) setBroken(true); }, []);
  return (
    <span className="app-logo" style={{ width: size, height: size, fontSize: size * 0.42 }} aria-hidden="true">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {logo && !broken ? <img ref={look} src={logo} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setBroken(true)} /> : name.trim().charAt(0).toUpperCase()}
    </span>
  );
}
