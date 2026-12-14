/** Names are stored as typed (trimmed), and compared by their lowercase form. */
export function normalizeName(name: string): string {
  return name.trim().replace(/\s+/g, ' ').toLowerCase();
}
