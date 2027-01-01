/** The pointer's path, as plain numbers: an arc from one place to another, slower at both ends. */
export type Point = { x: number; y: number };

/** Longer ways take longer, within reason. In milliseconds. */
export const flightTime = (from: Point, to: Point) => Math.min(1300, Math.max(450, 380 + Math.hypot(to.x - from.x, to.y - from.y) * 0.85));
const ease = (t: number) => (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2);

/** Where it is after share `t` (0 to 1) of the time, and how far it leans into the turn, in degrees. */
export function flightAt(from: Point, to: Point, t: number): Point & { lean: number } {
  const s = ease(Math.min(1, Math.max(0, t)));
  const distance = Math.hypot(to.x - from.x, to.y - from.y);
  const middle = { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 - Math.min(140, distance * 0.28) };
  const at = (a: number, b: number, c: number) => (1 - s) ** 2 * a + 2 * (1 - s) * s * b + s ** 2 * c;
  const slope = { x: 2 * (1 - s) * (middle.x - from.x) + 2 * s * (to.x - middle.x), y: 2 * (1 - s) * (middle.y - from.y) + 2 * s * (to.y - middle.y) };
  // Upright at both ends, leaning most half way.
  const lean = distance < 1 ? 0 : Math.max(-1, Math.min(1, (slope.x + slope.y * 0.5) / distance)) * 28 * Math.sin(Math.PI * s);
  return { x: at(from.x, middle.x, to.x), y: at(from.y, middle.y, to.y), lean };
}

/** Where the pointer's tip should rest on a box: inside it, near its lower right, but on the text of a wide one. */
export const restingPoint = (box: { left: number; top: number; width: number; height: number }): Point => ({ x: box.left + Math.min(box.width * 0.6, 120), y: box.top + box.height * 0.65 });
