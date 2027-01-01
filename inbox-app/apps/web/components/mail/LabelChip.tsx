import type { CSSProperties } from "react";
import { categoryColor, labelColor } from "./label-color";

const color = (name: string) => ({ "--label": labelColor(name) }) as CSSProperties;

/** A label on a conversation, in its own colour. */
export const LabelChip = ({ name }: { name: string }) => <span className="mail-label" style={color(name)}>{name}</span>;
/** The same colour as a dot, for lists of labels. */
export const LabelDot = ({ name }: { name: string }) => <span className="mail-label-dot" style={color(name)} aria-hidden="true" />;
/** A category of senders, for the same lists. Square, so it is not taken for a label. */
export const CategoryDot = ({ color: chosen }: { color: string }) => <span className="mail-label-dot mail-category-dot" style={{ "--label": categoryColor(chosen) } as CSSProperties} aria-hidden="true" />;
