"use client";

import { useEffect } from "react";

/**
 * Charts are drawn as wide as the screen. On paper they would be cut off at
 * the right edge, so just before printing each one is told its own size, and
 * the print styles scale it to the page.
 */
export function PrintFit() {
  useEffect(() => {
    const fit = () => {
      for (const svg of document.querySelectorAll<SVGSVGElement>(".rep .ui-chart-plot svg")) svg.setAttribute("viewBox", `0 0 ${svg.getAttribute("width")} ${svg.getAttribute("height")}`);
    };
    const undo = () => { for (const svg of document.querySelectorAll(".rep .ui-chart-plot svg")) svg.removeAttribute("viewBox"); };
    window.addEventListener("beforeprint", fit);
    window.addEventListener("afterprint", undo);
    return () => { window.removeEventListener("beforeprint", fit); window.removeEventListener("afterprint", undo); };
  }, []);
  return null;
}
