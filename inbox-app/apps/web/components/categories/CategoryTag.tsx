import type { CategoryColor } from "@app/core";
import Link from "next/link";
import { Badge } from "@/components/ui";

const DOT: Record<CategoryColor, string> = {
  grey: "var(--muted)", green: "var(--series-1)", purple: "var(--series-2)", orange: "var(--series-3)", blue: "var(--series-4)", red: "var(--bad)", amber: "var(--warn)",
};
export const COLOR_NAME: Record<CategoryColor, string> = { grey: "Grey", green: "Green", purple: "Purple", orange: "Orange", blue: "Blue", red: "Red", amber: "Amber" };

export const ColorDot = ({ color }: { color: string | null }) => (
  <span aria-hidden="true" style={{ width: 9, height: 9, borderRadius: "50%", flex: "none", display: "inline-block", background: DOT[color as CategoryColor] ?? DOT.grey }} />
);

/** A category's name with its colour. With `href` it links to the category. */
export function CategoryTag({ name, color, href }: { name: string; color: string | null; href?: string }) {
  const tag = (
    <Badge>
      <ColorDot color={color} /> {name}
    </Badge>
  );
  return href ? <Link href={href}>{tag}</Link> : tag;
}
