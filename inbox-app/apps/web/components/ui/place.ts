/** Where floating things (menus, popovers, tooltips, listboxes) go. Pure, so it can be unit-tested. */

export type Placement = "bottom-start" | "bottom-end" | "bottom" | "top-start" | "top-end" | "top" | "right" | "left";

type Box = { top: number; left: number; right: number; bottom: number; width: number; height: number };

/** Where a floating box of the given size goes next to its anchor. Pure, so it can be tested. */
export function placeFloating(a: Box, f: { width: number; height: number }, viewport: { width: number; height: number }, placement: Placement, gap = 6, margin = 8): { top: number; left: number } {
  const [side, align = "center"] = placement.split("-");
  let top: number;
  let left: number;
  if (side === "right" || side === "left") {
    const roomRight = viewport.width - a.right - gap - margin;
    const roomLeft = a.left - gap - margin;
    const onRight = side === "right" ? f.width <= roomRight || roomRight >= roomLeft : !(f.width <= roomLeft || roomLeft >= roomRight);
    left = onRight ? a.right + gap : a.left - gap - f.width;
    top = a.top + a.height / 2 - f.height / 2;
  } else {
    const roomBelow = viewport.height - a.bottom - gap - margin;
    const roomAbove = a.top - gap - margin;
    const below = side === "bottom" ? f.height <= roomBelow || roomBelow >= roomAbove : !(f.height <= roomAbove || roomAbove >= roomBelow);
    top = below ? a.bottom + gap : a.top - gap - f.height;
    left = align === "start" ? a.left : align === "end" ? a.right - f.width : a.left + a.width / 2 - f.width / 2;
  }
  left = Math.max(margin, Math.min(left, viewport.width - f.width - margin));
  top = Math.max(margin, Math.min(top, viewport.height - f.height - margin));
  return { top: Math.round(top), left: Math.round(left) };
}
