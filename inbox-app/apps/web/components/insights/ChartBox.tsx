import type { ReactNode } from "react";

/**
 * Holds a chart. The kit's charts carry a screen-reader data table that is
 * taller and wider than its 1px box on narrow screens and makes the page
 * scroll sideways; clipping it here keeps the page still. (Reported for a fix in the kit.)
 */
export function ChartBox({ children }: { children: ReactNode }) {
  return <div style={{ position: "relative", overflow: "hidden", minWidth: 0 }}>{children}</div>;
}
