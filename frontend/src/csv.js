// Spreadsheet programs can interpret CSV cells beginning with these characters
// as formulas, even when the cell is quoted.
export function csvCell(value) {
  const raw = String(value ?? '');
  const safe = /^[\s\u0000-\u001f]*[=+@-]/.test(raw) ? `'${raw}` : raw;
  return `"${safe.replace(/"/g, '""')}"`;
}

export function toCSV(rows, columns) {
  const header = columns.map((column) => csvCell(column.label)).join(',');
  const body = rows.map((row) => columns.map((column) =>
    csvCell(column.csv ? column.csv(row) : row[column.key])).join(',')).join('\n');
  return `${header}\n${body}`;
}
