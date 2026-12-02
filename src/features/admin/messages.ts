// Outcome messages travel in the URL as short codes only; text from the URL is never rendered.
const MESSAGES = [
  'Already reviewed.',
  'Please confirm all three checks.',
  'Please give a reason of 10 to 500 characters.',
  "You can't review your own application.",
  'Something went wrong, please try again.',
] as const;

export function adminCodeForMessage(message: string): string {
  const i = MESSAGES.indexOf(message as (typeof MESSAGES)[number]);
  return `a${i === -1 ? MESSAGES.length - 1 : i}`;
}

export function adminMessageForCode(code: string | undefined): string | undefined {
  const m = /^a(\d)$/.exec(code ?? '');
  return m ? MESSAGES[Number(m[1])] : undefined;
}

