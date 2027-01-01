import type { CSSProperties } from "react";
import { labelColor } from "./label-color";

const color = (name: string) => ({ "--label": labelColor(name) }) as CSSProperties;

/** A label on a conversation, in its own colour. */
export const LabelChip = ({ name }: { name: string }) => <span className="mail-label" style={color(name)}>{name}</span>;
/** The same colour as a dot, for lists of labels. */
export const LabelDot = ({ name }: { name: string }) => <span className="mail-label-dot" style={color(name)} aria-hidden="true" />;
