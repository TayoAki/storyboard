import type { SVGProps } from "react";
import { cx } from "./cx";

// 24x24 grid, drawn with a 1.75 stroke. Each entry is the inner SVG markup's path data.
const PATHS = {
  activity: "M3 12h4l3-8 4 16 3-8h4",
  alert: "M12 4 2.5 20h19L12 4Zm0 6v5m0 2.5v.5",
  archive: "M3 5h18v4H3zM5 9v10h14V9M10 13h4",
  "arrow-left": "M19 12H5m6-6-6 6 6 6",
  "arrow-right": "M5 12h14m-6-6 6 6-6 6",
  bell: "M6 17V11a6 6 0 0 1 12 0v6l2 2H4l2-2Zm4 4h4",
  calendar: "M4 6h16v14H4zM4 10h16M8 3v5m8-5v5",
  chart: "M4 20V4m0 16h16M8 16v-5m4 5V8m4 8v-3",
  chat: "M4 5h16v11H10l-4 4v-4H4z",
  check: "m5 12.5 4.5 4.5L19 7.5",
  "check-circle": "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Zm-4-9 3 3 5-6",
  "chevron-down": "m6 9 6 6 6-6",
  "chevron-left": "m15 6-6 6 6 6",
  "chevron-right": "m9 6 6 6-6 6",
  "chevron-up": "m6 15 6-6 6 6",
  clock: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Zm0-14v5l3 2",
  close: "M6 6l12 12M18 6 6 18",
  copy: "M9 9h11v11H9zM5 15H4V4h11v1",
  dot: "M12 13.5a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3Z",
  download: "M12 4v11m-5-4 5 5 5-5M5 20h14",
  edit: "M4 20h4L19 9l-4-4L4 16v4Zm9-13 4 4",
  external: "M14 4h6v6m0-6-9 9M18 14v6H4V6h6",
  eye: "M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Zm9.5 3a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z",
  filter: "M4 5h16l-6 8v6l-4-2v-4L4 5Z",
  flask: "M9 3h6m-5 0v6L4.5 19a1.5 1.5 0 0 0 1.3 2h12.4a1.5 1.5 0 0 0 1.3-2L14 9V3M7.5 15h9",
  grid: "M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z",
  help: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Zm-2.5-11.5a2.5 2.5 0 1 1 3.5 2.3c-.7.4-1 .9-1 1.7m0 2.5v.5",
  home: "M4 11 12 4l8 7v9h-5v-6H9v6H4v-9Z",
  inbox: "M4 13 6.5 5h11L20 13v6H4v-6Zm0 0h5l1 2.5h4l1-2.5h5",
  info: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Zm0-10v6m0-9.5v.5",
  key: "M8 20a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm3-7 9-9m-4 4 3 3m-6 0 2 2",
  link: "M10 14a4 4 0 0 0 5.7 0l3-3A4 4 0 0 0 13 5.300l-1 1m2 3.700a4 4 0 0 0-5.7 0l-3 3A4 4 0 0 0 11 18.700l1-1",
  list: "M8 6h12M8 12h12M8 18h12M4 6h.5M4 12h.5M4 18h.5",
  lock: "M6 11h12v9H6zM8.5 11V8a3.5 3.5 0 0 1 7 0v3",
  mail: "M3 6h18v12H3zM3 7l9 7 9-7",
  menu: "M4 7h16M4 12h16M4 17h16",
  phone: "M7 3h10v18H7zM11 18h2",
  pause: "M9 5v14M15 5v14",
  record: "M12 20a8 8 0 1 0 0-16 8 8 0 0 0 0 16Zm0-5a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z",
  mic: "M12 15a3 3 0 0 0 3-3V6a3 3 0 0 0-6 0v6a3 3 0 0 0 3 3Zm-6.5-3.500a6.5 6.5 0 0 0 13 0M12 18v3",
  moon: "M20 14.500A8 8 0 0 1 9.5 4 8 8 0 1 0 20 14.500Z",
  more: "M5 13a1 1 0 1 0 0-2 1 1 0 0 0 0 2Zm7 0a1 1 0 1 0 0-2 1 1 0 0 0 0 2Zm7 0a1 1 0 1 0 0-2 1 1 0 0 0 0 2Z",
  plus: "M12 5v14M5 12h14",
  refresh: "M20 5v5h-5M4 19v-5h5m10.5-4A8 8 0 0 0 5.3 8.500M4.5 14a8 8 0 0 0 14.2 1.5",
  reply: "m9 7-5 5 5 5m-5-5h9a7 7 0 0 1 7 7",
  search: "M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14Zm5-2 4.5 4.5",
  send: "M21 3 10 14m11-11-7 18-4-7-7-4 18-7Z",
  settings: "M4 7h9m4 0h3M4 17h3m4 0h9M15 4.500a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5Zm-6 10a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5Z",
  shield: "M12 3 5 6v6c0 4.5 3 7.5 7 9 4-1.5 7-4.5 7-9V6l-7-3Zm-3 9 2.5 2.500L15.5 10",
  sidebar: "M3.5 5h17v14h-17zM9 5v14",
  sliders: "M4 7h16M7 12h10M10 17h4",
  sort: "m8 9 4-4 4 4M8 15l4 4 4-4",
  stop: "M7 7h10v10H7z",
  star: "m12 3.5 2.6 5.4 5.9.800-4.3 4.1 1.1 5.800L12 16.800l-5.3 2.8 1.1-5.800L3.5 9.700l5.9-.800L12 3.500Z",
  sun: "M12 16.500a4.5 4.5 0 1 0 0-9 4.5 4.5 0 0 0 0 9ZM12 2.500v2m0 15v2M2.5 12h2m15 0h2M5.3 5.300l1.4 1.400m10.6 10.6 1.4 1.400m0-13.4-1.4 1.400M6.7 17.300l-1.4 1.4",
  tag: "M4 4h7.500l8.5 8.5-7.5 7.500L4 11.500V4Zm4 4h.5",
  trash: "M5 7h14M10 4h4M7 7l1 13h8l1-13M10.5 11v5m3-5v5",
  undo: "M4 9h10a6 6 0 0 1 0 12H8M4 9l4-4M4 9l4 4",
  upload: "M12 16V5m-5 4 5-5 5 5M5 20h14",
  user: "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm-7.5 8.500a7.5 7.5 0 0 1 15 0",
  users: "M9 12a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7Zm-6.5 7.500a6.5 6.5 0 0 1 13 0M16 5.200a3.5 3.5 0 0 1 0 6.600m2 2.200a6.5 6.5 0 0 1 3.5 5.5",
  volume: "M4 10v4h3.500L12 18V6L7.5 10H4Zm11.500-1a4 4 0 0 1 0 6m2.5-8.500a7.5 7.5 0 0 1 0 11",
  "volume-off": "M4 10v4h3.500L12 18V6L7.5 10H4Zm12 0 5 5m0-5-5 5",
  "x-circle": "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18ZM9 9l6 6m0-6-6 6",
  wave: "M4 10.500v3M8 7v10M12 4v16M16 8v8M20 10.500v3",
  zap: "M13 3 5 13.500h6L10 21l8.5-11H12.500L13 3Z",
} as const;

export type IconName = keyof typeof PATHS;
export const ICON_NAMES = Object.keys(PATHS) as IconName[];

export type IconProps = Omit<SVGProps<SVGSVGElement>, "name"> & {
  /** A name from the set. Unknown names draw a small dot instead of failing. */
  name: IconName | (string & {});
  /** Pixel size (width and height). Default 18. */
  size?: number;
  /** Accessible name. Without it the icon is decorative and hidden from assistive tech. */
  label?: string;
};

/** Inline SVG icon that takes the current text colour. */
export function Icon({ name, size = 18, label, className, ...rest }: IconProps) {
  const d = (PATHS as Record<string, string>)[name] ?? PATHS.dot;
  return (
    <svg
      className={cx("ui-icon", className)}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      focusable="false"
      {...rest}
    >
      <path d={d} />
    </svg>
  );
}
