// Pure helpers (no server-only) so the guard's decision and its URL code can be unit-tested.
export type AccountStatus = 'active' | 'paused' | 'removed';

export const PAUSED_MESSAGE = 'Your account is paused. Contact support.';

// Outcome messages travel in the URL as short codes only; text from the URL is never rendered.
const MESSAGES = [PAUSED_MESSAGE] as const;

/** null only for an active account; paused, removed, unknown or missing status all block (fail closed). */
export function accountBlockMessage(status: AccountStatus | null | undefined): string | null {
  return status === 'active' ? null : PAUSED_MESSAGE;
}

export function codeForMessage(message: string): string {
  const i = MESSAGES.indexOf(message as (typeof MESSAGES)[number]);
  return `e${i === -1 ? 0 : i}`;
}

/** Unknown or tampered codes return undefined. */
export function messageForCode(code: string | undefined): string | undefined {
  const m = /^e(\d{1,2})$/.exec(code ?? '');
  return m ? MESSAGES[Number(m[1])] : undefined;
}
