/** Every label has a colour of its own, the same on every screen: picked from the app's colours by its name. */
const COLORS = ["--series-1", "--series-2", "--series-3", "--series-4", "--code-literal", "--warn", "--bad", "--info"];

export function labelColor(name: string): string {
  let sum = 0;
  for (const letter of name.toLowerCase()) sum = (sum * 31 + letter.codePointAt(0)!) % 9973;
  return `var(${COLORS[sum % COLORS.length]})`;
}
