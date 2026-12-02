// Outcome messages travel in the URL as short codes only; text from the URL is never rendered.
const MESSAGES = [
  'Please verify your identity first.',
  'Your application has already been approved.',
  'Your application is under review.',
  "We couldn't verify that licence.",
  'This licence is not in your name.',
  'Your licence has expired.',
  "We couldn't reach the ID service, please try again.",
  "We couldn't reach the bank service, please try again.",
  'Licence number must be 11-12 letters or digits',
  'Enter a valid Nigerian plate number, e.g. ABC123DE.',
  'Check the vehicle make.',
  'Check the vehicle model.',
  'Check the vehicle colour.',
  'Check the vehicle year.',
  'Check the vehicle seats.',
  'Check the vehicle details.',
  'This vehicle is already registered.',
  'Please upload a JPG, PNG, WebP or PDF file.',
  'Please upload a JPG, PNG or WebP photo.',
  'That file is too large (max 8 MB).',
  'That file is too large (max 4 MB).',
  'Please choose a file.',
  'Please choose your bank.',
  'Account number must be 10 digits.',
  "We couldn't find that account.",
  'The account must be in your own name.',
  'Too many attempts. Try again in 24 hours.',
  'Something went wrong, please try again.',
  'Still needed: ',
] as const;

const STILL_NEEDED = MESSAGES.length - 1;
const GENERIC = MESSAGES.indexOf('Something went wrong, please try again.');

export function codeForMessage(message: string): string {
  if (message.startsWith(MESSAGES[STILL_NEEDED])) return `e${STILL_NEEDED}.${encodeURIComponent(message.slice(MESSAGES[STILL_NEEDED].length))}`;
  const i = MESSAGES.indexOf(message as (typeof MESSAGES)[number]);
  return `e${i === -1 ? GENERIC : i}`;
}

const ITEMS = ['licence', 'vehicle', 'vehicle front', 'vehicle back', 'vehicle interior', 'vehicle papers', 'insurance', 'bank account'];

/** Unknown or tampered codes return undefined. */
export function messageForCode(code: string | undefined): string | undefined {
  const m = /^e(\d{1,2})(?:\.(.*))?$/.exec(code ?? '');
  if (!m) return undefined;
  const i = Number(m[1]);
  if (i === STILL_NEEDED) {
    let list: string[];
    try { list = decodeURIComponent(m[2] ?? '').split(', '); } catch { return undefined; }
    if (list.length === 0 || !list.every((x) => ITEMS.includes(x))) return undefined;
    return `${MESSAGES[STILL_NEEDED]}${list.join(', ')}`;
  }
  if (m[2] !== undefined) return undefined;
  return MESSAGES[i];
}
