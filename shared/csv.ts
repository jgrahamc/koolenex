// CSV quoting is not enough to prevent spreadsheet formula execution.
export function csvCell(value: unknown): string {
  let text = String(value ?? '');
  // Leave true numbers numeric; neutralise formula-like text from imports.
  if (typeof value !== 'number' && /^(?:[\s]*[=+@-]|[\t\r\n])/.test(text))
    text = "'" + text;
  return '"' + text.replace(/"/g, '""') + '"';
}
