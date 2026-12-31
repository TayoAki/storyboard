/** Reading and writing CSV files. Pure. A file a person uploads is untrusted, and so is what other people wrote into one we make. */

export const CSV_LIMITS = { bytes: 2_000_000, rows: 5000, columns: 60, cell: 5000 } as const;

export type CsvTable = { ok: true; header: string[]; rows: string[][]; /** Line in the file at which each row starts. */ lines: number[] } | { ok: false; error: string };

/** The separator that splits the first line into the most columns: comma, semicolon (many European spreadsheets) or tab. */
function separatorOf(text: string): string {
  const first = text.split(/\r?\n/, 1)[0] ?? "";
  const outside = first.replace(/"[^"]*"/g, "");
  return [",", ";", "\t"].map((mark) => ({ mark, n: outside.split(mark).length })).sort((a, b) => b.n - a.n)[0]!.mark;
}

/** Quoted fields may hold separators, doubled quotes and line breaks. Empty lines are skipped. */
export function parseCsv(input: string): CsvTable {
  const text = input.replace(/^\uFEFF/, "");
  if (text.length > CSV_LIMITS.bytes) return { ok: false, error: "The file is too big. Split it into parts of up to 2 MB." };
  if (text.includes("\u0000")) return { ok: false, error: "This is not a text file. Save the sheet as CSV (UTF-8) and try again." };
  const separator = separatorOf(text);
  const all: { cells: string[]; line: number }[] = [];
  let cells: string[] = [];
  let cell = "";
  let quoted = false;
  let line = 1;
  let started = 1;
  const endCell = () => { cells.push(cell.trim()); cell = ""; };
  const endRow = () => {
    endCell();
    if (cells.some((value) => value !== "")) all.push({ cells, line: started });
    cells = [];
  };
  for (let i = 0; i < text.length; i++) {
    const char = text[i]!;
    if (quoted) {
      if (char === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (char === '"') quoted = false;
      else { if (char === "\n") line++; cell += char; }
    } else if (char === '"' && cell.trim() === "") { cell = ""; quoted = true; }
    else if (char === separator) endCell();
    else if (char === "\n") { endRow(); line++; started = line; if (all.length > CSV_LIMITS.rows + 1) break; }
    else if (char !== "\r") cell += char;
  }
  if (quoted) return { ok: false, error: `A quote opened in the row that starts on line ${started} is never closed.` };
  endRow();
  const [header, ...rows] = all;
  if (!header) return { ok: false, error: "The file is empty." };
  if (header.cells.length > CSV_LIMITS.columns) return { ok: false, error: `The file has more than ${CSV_LIMITS.columns} columns.` };
  if (rows.length === 0) return { ok: false, error: "The file has a header but no rows." };
  if (rows.length > CSV_LIMITS.rows) return { ok: false, error: `The file has more than ${CSV_LIMITS.rows.toLocaleString("en")} rows. Split it into parts.` };
  if (rows.some((row) => row.cells.some((value) => value.length > CSV_LIMITS.cell))) return { ok: false, error: `A cell holds more than ${CSV_LIMITS.cell.toLocaleString("en")} characters.` };
  return { ok: true, header: header.cells, rows: rows.map((row) => header.cells.map((_, i) => unguard(row.cells[i] ?? ""))), lines: rows.map((row) => row.line) };
}

/** A spreadsheet runs a cell that starts with one of these as a formula, also after spaces or as a full-width character. */
const FORMULA = /^[\s\u00a0\u200b\ufeff]*[=+\-@|%\uff1d\uff0b\uff0d\uff20]|^[\t\r\n]/;

/** Text that a spreadsheet shows as text: an apostrophe in front stops it from being a formula. */
export const guardCell = (value: string): string => (FORMULA.test(value) ? `'${value}` : value);
/** Takes our own apostrophe off again, so a file we made comes back unchanged. */
const unguard = (value: string): string => (value.startsWith("'") && FORMULA.test(value.slice(1)) ? value.slice(1) : value);

/** Every cell is guarded, then quoted when it needs to be. Starts with a mark that makes Excel read it as UTF-8. */
export function toCsv(header: readonly string[], rows: readonly (readonly (string | number | null | undefined)[])[]): string {
  const cell = (value: string | number | null | undefined) => {
    const text = typeof value === "number" ? String(value) : guardCell(value ?? "");
    return /[",;\t\r\n]/.test(text) || text !== text.trim() ? `"${text.replace(/"/g, '""')}"` : text;
  };
  return `\uFEFF${[header, ...rows].map((row) => row.map(cell).join(",")).join("\r\n")}\r\n`;
}
