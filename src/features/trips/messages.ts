// Outcome messages travel in the URL as short codes only; text from the URL is never rendered.
const MESSAGES = [
  'Only approved drivers can post trips.',
  'Choose 2 to 6 different stops.',
  'Enter a departure time like 06:45.',
  'Choose a date within the next 60 days.',
  'Choose at least one day.',
  'Choose a start date from today onwards.',
  'End date must be after the start date.',
  'Price must be between ₦28 and ₦48 per km.',
  'Only women drivers can offer women-only rides.',
  'Choose a departure time later today.',
  'Only company members can post company trips.',
  'Something went wrong, please try again.',
] as const;
// "You can offer at most {n} seats." carries n (1..7) in the code: e100.<n>
const SEATS_PREFIX = 'You can offer at most ';
const SEATS_RE = /^You can offer at most ([1-7]) seats\.$/;
const GENERIC = MESSAGES.length - 1;

export function codeForMessage(message: string): string {
  const s = SEATS_RE.exec(message);
  if (s) return `e100.${s[1]}`;
  const i = MESSAGES.indexOf(message as (typeof MESSAGES)[number]);
  return `e${i === -1 ? GENERIC : i}`;
}

/** Unknown or tampered codes return undefined. */
export function messageForCode(code: string | undefined): string | undefined {
  const s = /^e100\.([1-7])$/.exec(code ?? '');
  if (s) return `${SEATS_PREFIX}${s[1]} seats.`;
  const m = /^e(\d{1,2})$/.exec(code ?? '');
  return m ? MESSAGES[Number(m[1])] : undefined;
}
