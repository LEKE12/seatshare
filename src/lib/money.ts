/** Formats integer kobo as naira with ',' separators and no decimals (rounded to nearest naira). */
export function formatNaira(kobo: number): string {
  const naira = Math.round(Math.abs(kobo) / 100);
  const digits = String(naira).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${kobo < 0 && naira !== 0 ? '-' : ''}₦${digits}`;
}

/** Naira text ("5000", "5,000.50") to integer kobo, or null when not a non-negative amount. */
export function nairaToKobo(input: string): number | null {
  const m = /^(\d{1,9})(?:\.(\d{1,2}))?$/.exec(input.replace(/[,\s₦]/g, ''));
  if (!m) return null;
  return Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0') || 0);
}
