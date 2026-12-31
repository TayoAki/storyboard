/** One line of a CSV file. A cell that a spreadsheet would run as a formula gets a leading apostrophe. */
export const csvRow = (cells: unknown[]): string =>
  cells.map((cell) => {
    const text = cell === null || cell === undefined ? "" : String(cell);
    return `"${(/^[\s]*[=+\-@\t\r]/.test(text) ? `'${text}` : text).replace(/"/g, '""')}"`;
  }).join(",");
