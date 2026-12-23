/**
 * A spreadsheet runs a cell that starts with one of these characters as a
 * formula. The leading quote makes it plain text.
 */
export function neutralizeFormula(text: string): string {
  return /^[=\-+@\t\r]/.test(text) ? `'${text}` : text;
}
