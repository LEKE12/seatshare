/** Formats integer kobo as naira with ',' separators and no decimals (rounded to nearest naira). */
export function formatNaira(kobo: number): string {
  const naira = Math.round(Math.abs(kobo) / 100);
  const digits = String(naira).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${kobo < 0 && naira !== 0 ? '-' : ''}₦${digits}`;
}
